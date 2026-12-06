//! Control patterns (09-threat-modeling.md, "Control patterns"): reusable controls such as an API gateway, named
//! by the component types they suit and the threat categories they address.
//!
//! A pattern only *suggests*: the open threats on a component that the pattern could cover are offered, and a
//! person links them one by one. No rating changes by itself.

use std::collections::HashSet;

use uuid::Uuid;

use super::{
    ArchComponent, ControlCategory, ControlType, StrideCategory, TargetKind, Threat, ThreatStatus,
};
use StrideCategory::{
    DenialOfService as Dos, ElevationOfPrivilege as Eop, InformationDisclosure as Info,
    Repudiation as Repud, Spoofing as Spoof, Tampering as Tamper,
};

/// A built-in control pattern.
#[derive(Debug, Clone, Copy)]
pub struct Pattern {
    /// Stable key.
    pub key: &'static str,
    /// Name of the control it creates.
    pub name: &'static str,
    /// What the control does and what to verify.
    pub description: &'static str,
    /// Component types it suits (`ArchComponentType` keys).
    pub component_types: &'static [&'static str],
    /// Threat categories it addresses.
    pub categories: &'static [StrideCategory],
    /// Control category.
    pub category: ControlCategory,
    /// Control type.
    pub control_type: ControlType,
}

/// The built-in patterns.
pub const PATTERNS: &[Pattern] = &[
    Pattern {
        key: "api-gateway",
        name: "API gateway in front of the service",
        description: "Authenticate callers, rate-limit and validate requests at the gateway before they reach the service.",
        component_types: &["api", "service", "web-frontend", "api-gateway"],
        categories: &[Spoof, Dos, Eop],
        category: ControlCategory::ApplicationNetwork,
        control_type: ControlType::Preventive,
    },
    Pattern {
        key: "waf",
        name: "Web application firewall",
        description: "Filter malicious requests (injection, abuse) in front of internet-facing web components.",
        component_types: &["web-frontend", "api", "api-gateway"],
        categories: &[Tamper, Dos, Eop],
        category: ControlCategory::ApplicationNetwork,
        control_type: ControlType::Preventive,
    },
    Pattern {
        key: "central-authentication",
        name: "Central authentication with multi-factor",
        description: "Sign users in through the identity provider with multi-factor authentication instead of local passwords.",
        component_types: &["web-frontend", "mobile-app", "api", "service", "desktop-client"],
        categories: &[Spoof, Eop],
        category: ControlCategory::IdentityAccess,
        control_type: ControlType::Preventive,
    },
    Pattern {
        key: "encryption-at-rest",
        name: "Encryption at rest with managed keys",
        description: "Encrypt stored data with keys held in a key management service, and restrict who can read the keys.",
        component_types: &["relational-database", "object-storage", "file-store", "cache", "search-index", "backup"],
        categories: &[Info, Tamper],
        category: ControlCategory::DataProtection,
        control_type: ControlType::Preventive,
    },
    Pattern {
        key: "secrets-management",
        name: "Secrets from a secrets manager",
        description: "Keep credentials out of code and configuration; fetch and rotate them from a secrets manager.",
        component_types: &["service", "worker", "api", "serverless-function", "scheduler"],
        categories: &[Info, Spoof],
        category: ControlCategory::DataProtection,
        control_type: ControlType::Preventive,
    },
    Pattern {
        key: "audit-logging",
        name: "Tamper-evident audit logging",
        description: "Record who did what with a trusted time and ship the log to storage the component cannot change.",
        component_types: &["api", "service", "web-frontend", "relational-database", "identity-provider", "api-gateway"],
        categories: &[Repud, Tamper],
        category: ControlCategory::DetectionResponse,
        control_type: ControlType::Detective,
    },
    Pattern {
        key: "input-validation",
        name: "Central input validation",
        description: "Validate every input against a schema at the boundary and reject what does not fit.",
        component_types: &["api", "service", "web-frontend", "webhook", "worker", "serverless-function"],
        categories: &[Tamper, Eop],
        category: ControlCategory::SecureDevelopment,
        control_type: ControlType::Preventive,
    },
    Pattern {
        key: "message-signing",
        name: "Signed and replay-protected messages",
        description: "Sign messages and webhooks and reject replays, so a sender cannot be forged or later deny sending.",
        component_types: &["message-broker", "webhook", "external-connector"],
        categories: &[Spoof, Tamper, Repud],
        category: ControlCategory::ApplicationNetwork,
        control_type: ControlType::Preventive,
    },
];

/// The pattern with this key.
pub fn pattern(key: &str) -> Option<&'static Pattern> {
    PATTERNS.iter().find(|p| p.key == key)
}

/// Open threats a pattern could cover on one component.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Suggestion {
    /// The pattern.
    pub key: &'static str,
    /// Open threats on the component in one of the pattern's categories that no control of the pattern on this
    /// component is linked to yet.
    pub threat_ids: Vec<Uuid>,
}

/// Suggestions for a component. `linked` holds the threats already linked to a control of each pattern on this
/// component, as `(pattern key, threat id)`.
pub fn suggest(
    component: &ArchComponent,
    threats: &[Threat],
    linked: &HashSet<(String, Uuid)>,
) -> Vec<Suggestion> {
    let ty = component.fields.component_type.as_str();
    PATTERNS
        .iter()
        .filter(|p| p.component_types.contains(&ty))
        .filter_map(|p| {
            let threat_ids: Vec<Uuid> = threats
                .iter()
                .filter(|t| t.fields.status == ThreatStatus::Open)
                .filter(|t| p.categories.contains(&t.fields.category))
                .filter(|t| {
                    t.fields
                        .targets
                        .iter()
                        .any(|x| x.kind == TargetKind::Component && x.id == component.audit.id)
                })
                .map(|t| t.audit.id)
                .filter(|id| !linked.contains(&(p.key.to_owned(), *id)))
                .collect();
            (!threat_ids.is_empty()).then_some(Suggestion {
                key: p.key,
                threat_ids,
            })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keys_are_unique_and_types_are_real_component_types() {
        let mut keys = HashSet::new();
        for p in PATTERNS {
            assert!(keys.insert(p.key), "{}", p.key);
            assert!(!p.categories.is_empty() && !p.component_types.is_empty());
            for t in p.component_types {
                assert!(
                    t.parse::<super::super::ArchComponentType>().is_ok(),
                    "{t} in {}",
                    p.key
                );
            }
        }
    }

    #[test]
    fn a_pattern_is_found_by_key() {
        assert!(pattern("api-gateway").is_some() && pattern("nope").is_none());
    }
}
