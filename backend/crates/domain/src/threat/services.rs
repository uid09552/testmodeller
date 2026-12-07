//! Services: the interfaces a component exposes (ADR 0066), and the attack surface they make up.

use uuid::Uuid;

use super::arch::Architecture;
use super::protocols;
use super::Provenance;
use crate::entities::{string_enum, Audit};

string_enum!(
    /// Who can reach a service.
    Exposure {
        Internal => "internal",
        Partner => "partner",
        Internet => "internet",
        Management => "management",
    }
);
string_enum!(
    /// What a service is for.
    ServicePurpose {
        Business => "business",
        Admin => "admin",
        Health => "health",
        Debug => "debug",
    }
);

/// Editable fields of a service.
#[derive(Debug, Clone, PartialEq)]
pub struct ServiceFields {
    /// Component that exposes it.
    pub component_id: Uuid,
    /// Name.
    pub name: String,
    /// Catalogue key or `custom`.
    pub protocol: Option<String>,
    /// Text of a `custom` protocol.
    pub protocol_text: Option<String>,
    /// Port.
    pub port: Option<u16>,
    /// Who can reach it.
    pub exposure: Exposure,
    /// `none`, `unknown` or a method.
    pub authentication: String,
    /// Purpose.
    pub purpose: ServicePurpose,
}

/// A service of a component.
#[derive(Debug, Clone, PartialEq)]
pub struct Service {
    /// Audit fields.
    pub audit: Audit,
    /// Where it came from.
    pub provenance: Provenance,
    /// Editable fields.
    pub fields: ServiceFields,
}

impl Exposure {
    /// Rank from most to least closed: internal 0, management 1, partner 2, internet 3.
    pub fn rank(self) -> u8 {
        match self {
            Self::Internal => 0,
            Self::Management => 1,
            Self::Partner => 2,
            Self::Internet => 3,
        }
    }
}

/// An entry of the attack surface.
#[derive(Debug, Clone, PartialEq)]
pub struct SurfaceEntry<'a> {
    /// The service.
    pub service: &'a Service,
    /// Name of its component.
    pub component: &'a str,
    /// Authentication is none or not documented.
    pub unauthenticated: bool,
    /// Why it needs attention, if it does: an admin or debug service reachable from a less trusted zone.
    pub flag: Option<&'static str>,
}

/// Services whose component is internet-facing for the service list: a service marked `internet`.
pub fn exposes_internet(arch: &Architecture, component: Uuid) -> bool {
    arch.services
        .iter()
        .any(|s| s.fields.component_id == component && s.fields.exposure == Exposure::Internet)
}

/// Sets `internet_facing` of every component that has services from their exposure. The stored flag stays for
/// components without services.
pub fn derive_internet_facing(arch: &mut Architecture) {
    let ids: Vec<Uuid> = arch.components.iter().map(|c| c.audit.id).collect();
    for id in ids {
        let has = arch.services.iter().any(|s| s.fields.component_id == id);
        if has {
            let facing = exposes_internet(arch, id);
            if let Some(c) = arch.components.iter_mut().find(|c| c.audit.id == id) {
                c.fields.internet_facing = facing;
            }
        }
    }
}

/// Every service by exposure (most exposed first), with the attention flag: an `admin` or `debug` service that is not
/// `internal` is reachable from a less trusted place than the component's own zone would suggest.
pub fn attack_surface(arch: &Architecture) -> Vec<SurfaceEntry<'_>> {
    let mut v: Vec<SurfaceEntry<'_>> = arch
        .services
        .iter()
        .map(|s| {
            let unauthenticated = {
                let a = s.fields.authentication.trim();
                a.is_empty() || a.eq_ignore_ascii_case("none") || a.eq_ignore_ascii_case("unknown")
            };
            let admin = s.fields.purpose == ServicePurpose::Admin
                || s.fields.purpose == ServicePurpose::Debug
                || s.fields
                    .protocol
                    .as_deref()
                    .and_then(protocols::find)
                    .is_some_and(|p| p.admin);
            let flag = (admin
                && matches!(s.fields.exposure, Exposure::Internet | Exposure::Partner))
            .then_some("admin-or-debug-service-exposed");
            SurfaceEntry {
                service: s,
                component: arch
                    .component(s.fields.component_id)
                    .map_or("", |c| c.fields.name.as_str()),
                unauthenticated,
                flag,
            }
        })
        .collect();
    v.sort_by(|a, b| {
        b.service
            .fields
            .exposure
            .rank()
            .cmp(&a.service.fields.exposure.rank())
            .then_with(|| a.component.cmp(b.component))
            .then_with(|| a.service.fields.name.cmp(&b.service.fields.name))
    });
    v
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::threat::{testutil, ArchComponentType};

    fn svc(
        component: Uuid,
        name: &str,
        exposure: Exposure,
        purpose: ServicePurpose,
        auth: &str,
    ) -> Service {
        Service {
            audit: testutil::audit(),
            provenance: Provenance::default(),
            fields: ServiceFields {
                component_id: component,
                name: name.into(),
                protocol: Some("https".into()),
                protocol_text: None,
                port: Some(443),
                exposure,
                authentication: auth.into(),
                purpose,
            },
        }
    }

    #[test]
    fn exposure_drives_internet_facing_only_for_components_with_services() {
        let mut a = Architecture::default();
        let c1 = testutil::component(&mut a, "api", ArchComponentType::Api, None);
        let c2 = testutil::component(&mut a, "db", ArchComponentType::Service, None);
        a.components[1].fields.internet_facing = true; // stored flag, no services: stays
        a.services.push(svc(
            c1,
            "web",
            Exposure::Internet,
            ServicePurpose::Business,
            "oidc",
        ));
        derive_internet_facing(&mut a);
        assert!(a.component(c1).unwrap().fields.internet_facing);
        assert!(a.component(c2).unwrap().fields.internet_facing);
        a.services[0].fields.exposure = Exposure::Internal;
        derive_internet_facing(&mut a);
        assert!(!a.component(c1).unwrap().fields.internet_facing);
    }

    #[test]
    fn attack_surface_lists_most_exposed_first_and_flags_admin() {
        let mut a = Architecture::default();
        let c = testutil::component(&mut a, "api", ArchComponentType::Api, None);
        a.services.push(svc(
            c,
            "internal",
            Exposure::Internal,
            ServicePurpose::Business,
            "mtls",
        ));
        a.services.push(svc(
            c,
            "console",
            Exposure::Internet,
            ServicePurpose::Admin,
            "none",
        ));
        a.services.push(svc(
            c,
            "web",
            Exposure::Internet,
            ServicePurpose::Business,
            "oidc",
        ));
        a.services.push(svc(
            c,
            "debug",
            Exposure::Management,
            ServicePurpose::Debug,
            "unknown",
        ));
        let v = attack_surface(&a);
        let names: Vec<_> = v.iter().map(|e| e.service.fields.name.as_str()).collect();
        assert_eq!(names, ["console", "web", "debug", "internal"]);
        assert_eq!(v[0].flag, Some("admin-or-debug-service-exposed"));
        assert!(v[0].unauthenticated);
        assert_eq!(v[1].flag, None);
        assert_eq!(v[2].flag, None); // debug on the management network is where it belongs
    }
}
