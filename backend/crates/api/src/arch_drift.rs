//! Drift: the difference between the architecture in a threat model and a source read by `arch_import` (ADR 0057).
//! Pure. Elements are matched by name (flows by their two ends); nothing is changed by a comparison.

use serde::{Deserialize, Serialize};
use tm_domain::threat::arch::Architecture;
use tm_domain::threat::protocols;
use tm_domain::threat::services::Service;
use tm_domain::threat::TriState;

use crate::arch_import::Proposal;

/// One difference.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Finding {
    /// `added` (in the source, not modelled), `removed` (modelled, not in the source) or `changed`.
    pub change: String,
    /// `zone`, `component` or `flow`.
    pub kind: String,
    pub name: String,
    /// What differs, for `changed`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
}

fn key(s: &str) -> String {
    s.trim().to_lowercase()
}

fn finding(change: &str, kind: &str, name: &str, detail: Option<String>) -> Finding {
    Finding {
        change: change.into(),
        kind: kind.into(),
        name: name.into(),
        detail,
    }
}

/// Compares the model with the source.
pub fn diff(arch: &Architecture, src: &Proposal) -> Vec<Finding> {
    let mut out = Vec::new();
    let zone_name = |id| arch.zone(id).map(|z| z.fields.name.clone());
    for z in &src.zones {
        match arch
            .zones
            .iter()
            .find(|m| key(&m.fields.name) == key(&z.name))
        {
            None => out.push(finding("added", "zone", &z.name, None)),
            Some(m) if m.fields.kind != z.kind && z.kind != tm_domain::threat::ZoneKind::Other => {
                out.push(finding(
                    "changed",
                    "zone",
                    &z.name,
                    Some(format!(
                        "kind {} in the model, {} in the source",
                        m.fields.kind.as_str(),
                        z.kind.as_str()
                    )),
                ))
            }
            Some(_) => {}
        }
    }
    for m in &arch.zones {
        if !src
            .zones
            .iter()
            .any(|z| key(&z.name) == key(&m.fields.name))
        {
            out.push(finding("removed", "zone", &m.fields.name, None));
        }
    }
    for c in &src.components {
        match arch
            .components
            .iter()
            .find(|m| key(&m.fields.name) == key(&c.name))
        {
            None => out.push(finding("added", "component", &c.name, None)),
            Some(m) => {
                let mut d = Vec::new();
                if m.fields.component_type != c.component_type {
                    d.push(format!(
                        "type {} → {}",
                        m.fields.component_type.as_str(),
                        c.component_type.as_str()
                    ));
                }
                if m.fields.internet_facing != c.internet_facing {
                    d.push(format!(
                        "internet-facing {} → {}",
                        m.fields.internet_facing, c.internet_facing
                    ));
                }
                if let Some(z) = &c.zone {
                    let current = m.fields.zone_id.and_then(zone_name);
                    if current.as_deref().map(key) != Some(key(z)) {
                        d.push(format!(
                            "zone {} → {}",
                            current.unwrap_or_else(|| "none".into()),
                            z
                        ));
                    }
                }
                for sv in &c.services {
                    let modelled = arch
                        .services
                        .iter()
                        .filter(|x| x.fields.component_id == m.audit.id);
                    d.extend(service_changes(modelled, sv));
                }
                if !d.is_empty() {
                    out.push(finding("changed", "component", &c.name, Some(d.join("; "))));
                }
            }
        }
    }
    for m in &arch.components {
        if !src
            .components
            .iter()
            .any(|c| key(&c.name) == key(&m.fields.name))
        {
            out.push(finding("removed", "component", &m.fields.name, None));
        }
    }
    let cname = |id| {
        arch.component(id)
            .map(|c| c.fields.name.clone())
            .unwrap_or_default()
    };
    let pair = |a: &str, b: &str| (key(a), key(b));
    for f in &src.flows {
        let name = format!("{} → {}", f.source, f.target);
        match arch.flows.iter().find(|m| {
            pair(&cname(m.fields.source_id), &cname(m.fields.target_id))
                == pair(&f.source, &f.target)
        }) {
            None => out.push(finding("added", "flow", &name, None)),
            Some(m) => {
                let d = flow_changes(&m.fields, f);
                if !d.is_empty() {
                    out.push(finding("changed", "flow", &name, Some(d.join("; "))));
                }
            }
        }
    }
    for f in &arch.flows {
        let (s, t) = (cname(f.fields.source_id), cname(f.fields.target_id));
        // Only flows between components the source knows can be called removed.
        let known = |n: &str| src.components.iter().any(|c| key(&c.name) == key(n));
        if known(&s)
            && known(&t)
            && !src
                .flows
                .iter()
                .any(|x| pair(&x.source, &x.target) == pair(&s, &t))
        {
            out.push(finding("removed", "flow", &format!("{s} → {t}"), None));
        }
    }
    out
}

/// A protocol as people read it: the catalogue name, or the text of a custom one.
fn protocol_label(protocol: Option<&str>, text: Option<&str>) -> String {
    match protocol {
        None => "none".into(),
        Some(k) => protocols::find(k)
            .map(|p| p.name.to_owned())
            .or_else(|| text.map(str::to_owned))
            .unwrap_or_else(|| k.to_owned()),
    }
}

fn answer(t: TriState) -> &'static str {
    t.as_str()
}

/// What the source says about a flow that differs from the model. Only what the source states is compared: a missing
/// protocol, port or answer in the source is not a change.
fn flow_changes(m: &tm_domain::threat::FlowFields, f: &crate::arch_import::FlowIn) -> Vec<String> {
    let mut d = Vec::new();
    if let Some(p) = f.protocol.as_deref() {
        let (key_s, text_s) = protocols::normalize(Some(p), None);
        let same = key_s == m.protocol
            && (key_s.as_deref() != Some(protocols::CUSTOM)
                || text_s.as_deref().map(key) == m.protocol_text.as_deref().map(key));
        if !same {
            d.push(format!(
                "protocol {} → {}",
                protocol_label(m.protocol.as_deref(), m.protocol_text.as_deref()),
                protocol_label(key_s.as_deref(), text_s.as_deref())
            ));
        }
    }
    if let Some(port) = f.port {
        if m.port != Some(port) {
            d.push(format!(
                "port {} → {port}",
                m.port.map_or_else(|| "none".into(), |p| p.to_string())
            ));
        }
    }
    if let Some(v) = f.protocol_version.as_deref() {
        if m.protocol_version.as_deref().map(key) != Some(key(v)) {
            d.push(format!(
                "version {} → {v}",
                m.protocol_version.as_deref().unwrap_or("none")
            ));
        }
    }
    if let Some(e) = f.encrypted {
        if e != TriState::Unknown && m.encrypted != e {
            d.push(format!("encrypted {} → {}", answer(m.encrypted), answer(e)));
        }
    }
    if let Some(a) = f.authentication.as_deref() {
        if !a.eq_ignore_ascii_case("unknown") && key(&m.authentication) != key(a) {
            d.push(format!("authentication {} → {a}", m.authentication));
        }
    }
    d
}

/// A service of the source against the services of the same component, matched by port (or by name without a port).
fn service_changes<'a>(
    modelled: impl Iterator<Item = &'a Service>,
    sv: &crate::arch_import::ServiceIn,
) -> Vec<String> {
    let modelled: Vec<&Service> = modelled.collect();
    let found = modelled.iter().find(|m| match sv.port {
        Some(p) => m.fields.port == Some(p),
        None => key(&m.fields.name) == key(&sv.name),
    });
    let Some(m) = found else {
        return vec![format!("service {} is not in the model", sv.name)];
    };
    let mut d = Vec::new();
    if let Some(p) = sv.protocol.as_deref() {
        let (k, t) = protocols::normalize(Some(p), None);
        if k != m.fields.protocol {
            d.push(format!(
                "service {}: protocol {} → {}",
                sv.name,
                protocol_label(
                    m.fields.protocol.as_deref(),
                    m.fields.protocol_text.as_deref()
                ),
                protocol_label(k.as_deref(), t.as_deref())
            ));
        }
    }
    if m.fields.exposure != sv.exposure {
        d.push(format!(
            "service {}: exposure {} → {}",
            sv.name,
            m.fields.exposure.as_str(),
            sv.exposure.as_str()
        ));
    }
    d
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::arch_import::{parse, Format};

    #[test]
    fn an_empty_model_sees_everything_as_added() {
        let p = parse(Format::Csv, "kind,name,type\ncomponent,A,api")
            .unwrap()
            .proposal;
        let d = diff(&Architecture::default(), &p);
        assert_eq!(d, vec![finding("added", "component", "A", None)]);
    }

    fn modelled_flow(protocol: &str, port: u16, enc: TriState) -> tm_domain::threat::FlowFields {
        tm_domain::threat::FlowFields {
            source_id: uuid::Uuid::nil(),
            target_id: uuid::Uuid::nil(),
            relationship: tm_domain::threat::FlowRelationship::Calls,
            label: None,
            protocol: Some(protocol.into()),
            protocol_text: None,
            port: Some(port),
            protocol_version: None,
            target_service_id: None,
            bidirectional: false,
            authentication: "unknown".into(),
            encrypted: enc,
            asset_ids: vec![],
            data_classification: None,
            authorization_model: None,
            entry_point: false,
        }
    }

    #[test]
    fn a_changed_protocol_port_or_encryption_is_a_changed_flow() {
        let m = modelled_flow("https", 443, TriState::Yes);
        let csv = "kind,name,type,source,target,protocol,port,encrypted\n\
                   component,Web,web-frontend,,,,,\n\
                   component,API,api,,,,,\n\
                   flow,,calls,Web,API,http,80,no\n";
        let f = &crate::arch_import::parse(Format::Csv, csv)
            .unwrap()
            .proposal
            .flows[0];
        assert_eq!(
            flow_changes(&m, f),
            vec![
                "protocol HTTPS → HTTP",
                "port 443 → 80",
                "encrypted yes → no"
            ]
        );
        // What the source does not state is not a change.
        let bare = crate::arch_import::FlowIn::new(
            "Web".into(),
            "API".into(),
            tm_domain::threat::FlowRelationship::Calls,
        );
        assert!(flow_changes(&m, &bare).is_empty());
        // The same protocol in another spelling is no change.
        let mut same = bare;
        same.protocol = Some("HTTPS".into());
        same.port = Some(443);
        assert!(flow_changes(&m, &same).is_empty());
    }
}
