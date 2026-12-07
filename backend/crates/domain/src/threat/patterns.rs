//! Control patterns (09-threat-modeling.md, "Control patterns"): reusable controls such as an API gateway, named
//! by the component types they suit and the threat categories they address.
//!
//! A pattern only *suggests*: the open threats on a component that the pattern could cover are offered, and a
//! person links them one by one. No rating changes by itself.

use std::collections::HashSet;

use uuid::Uuid;

use super::{
    ArchComponent, ControlCategory, ControlType, Flow, StrideCategory, TargetKind, Threat,
    ThreatStatus,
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
    /// Catalogue protocols (`protocols::CATALOGUE` keys) it suits. A pattern with protocols applies to every
    /// component that has a data flow using one of them, whatever its type; empty means the types decide.
    pub protocols: &'static [&'static str],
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
        protocols: &[],
    },
    Pattern {
        key: "waf",
        name: "Web application firewall",
        description: "Filter malicious requests (injection, abuse) in front of internet-facing web components.",
        component_types: &["web-frontend", "api", "api-gateway"],
        categories: &[Tamper, Dos, Eop],
        category: ControlCategory::ApplicationNetwork,
        control_type: ControlType::Preventive,
        protocols: &[],
    },
    Pattern {
        key: "central-authentication",
        name: "Central authentication with multi-factor",
        description: "Sign users in through the identity provider with multi-factor authentication instead of local passwords.",
        component_types: &["web-frontend", "mobile-app", "api", "service", "desktop-client"],
        categories: &[Spoof, Eop],
        category: ControlCategory::IdentityAccess,
        control_type: ControlType::Preventive,
        protocols: &[],
    },
    Pattern {
        key: "encryption-at-rest",
        name: "Encryption at rest with managed keys",
        description: "Encrypt stored data with keys held in a key management service, and restrict who can read the keys.",
        component_types: &["relational-database", "object-storage", "file-store", "cache", "search-index", "backup"],
        categories: &[Info, Tamper],
        category: ControlCategory::DataProtection,
        control_type: ControlType::Preventive,
        protocols: &[],
    },
    Pattern {
        key: "secrets-management",
        name: "Secrets from a secrets manager",
        description: "Keep credentials out of code and configuration; fetch and rotate them from a secrets manager.",
        component_types: &["service", "worker", "api", "serverless-function", "scheduler"],
        categories: &[Info, Spoof],
        category: ControlCategory::DataProtection,
        control_type: ControlType::Preventive,
        protocols: &[],
    },
    Pattern {
        key: "audit-logging",
        name: "Tamper-evident audit logging",
        description: "Record who did what with a trusted time and ship the log to storage the component cannot change.",
        component_types: &["api", "service", "web-frontend", "relational-database", "identity-provider", "api-gateway"],
        categories: &[Repud, Tamper],
        category: ControlCategory::DetectionResponse,
        control_type: ControlType::Detective,
        protocols: &[],
    },
    Pattern {
        key: "input-validation",
        name: "Central input validation",
        description: "Validate every input against a schema at the boundary and reject what does not fit.",
        component_types: &["api", "service", "web-frontend", "webhook", "worker", "serverless-function"],
        categories: &[Tamper, Eop],
        category: ControlCategory::SecureDevelopment,
        control_type: ControlType::Preventive,
        protocols: &[],
    },
    Pattern {
        key: "message-signing",
        name: "Signed and replay-protected messages",
        description: "Sign messages and webhooks and reject replays, so a sender cannot be forged or later deny sending.",
        component_types: &["message-broker", "webhook", "external-connector"],
        categories: &[Spoof, Tamper, Repud],
        category: ControlCategory::ApplicationNetwork,
        control_type: ControlType::Preventive,
        protocols: &[],
    },
    Pattern {
        key: "tls-modern",
        name: "TLS 1.2 or later with modern ciphers",
        description: "Terminate TLS 1.2 or later with modern cipher suites on every HTTPS, HTTP/2, WebSocket and GraphQL endpoint, set HSTS, and verify with testssl.sh.",
        component_types: &[],
        categories: &[Info, Tamper],
        category: ControlCategory::DataProtection,
        control_type: ControlType::Preventive,
        protocols: &["https", "http2", "wss", "graphql", "doh"],
    },
    Pattern {
        key: "mtls-grpc",
        name: "Mutual TLS for gRPC",
        description: "Require client certificates between gRPC services, turn off server reflection outside development, and check that a plaintext call is refused.",
        component_types: &[],
        categories: &[Spoof, Info, Tamper],
        category: ControlCategory::IdentityAccess,
        control_type: ControlType::Preventive,
        protocols: &["grpc", "grpc-tls"],
    },
    Pattern {
        key: "ssh-key-only",
        name: "SSH with keys only and no root login",
        description: "Allow key-based SSH only, disable password and root login, restrict by source address and log every session.",
        component_types: &[],
        categories: &[Spoof, Eop],
        category: ControlCategory::IdentityAccess,
        control_type: ControlType::Preventive,
        protocols: &["ssh", "sftp"],
    },
    Pattern {
        key: "broker-auth-acl",
        name: "Authenticated clients and ACLs on the broker",
        description: "Require SASL/SCRAM, mTLS or credentials for every broker client and limit topics and queues by ACL, with TLS on the listener (Kafka, MQTT, AMQP).",
        component_types: &[],
        categories: &[Spoof, Tamper, Info],
        category: ControlCategory::IdentityAccess,
        control_type: ControlType::Preventive,
        protocols: &["kafka", "kafka-tls", "kafka-sasl", "mqtt", "mqtts", "amqp", "amqps"],
    },
    Pattern {
        key: "ldaps-signing",
        name: "LDAPS or StartTLS with signing",
        description: "Refuse simple binds over cleartext; require LDAPS or StartTLS and LDAP signing and channel binding.",
        component_types: &[],
        categories: &[Info, Spoof],
        category: ControlCategory::DataProtection,
        control_type: ControlType::Preventive,
        protocols: &["ldap", "ldaps"],
    },
    Pattern {
        key: "snmpv3-authpriv",
        name: "SNMPv3 with authentication and privacy",
        description: "Use SNMPv3 authPriv with per-user keys; turn off v1 and v2c and the default community strings.",
        component_types: &[],
        categories: &[Info, Tamper, Repud],
        category: ControlCategory::ApplicationNetwork,
        control_type: ControlType::Preventive,
        protocols: &["snmpv2", "snmpv3"],
    },
    Pattern {
        key: "smb-signing",
        name: "SMB signing and encryption",
        description: "Require SMB signing and encryption, disable SMB1 and NTLM relay paths, and keep shares off other zones.",
        component_types: &[],
        categories: &[Info, Tamper, Eop],
        category: ControlCategory::ApplicationNetwork,
        control_type: ControlType::Preventive,
        protocols: &["smb", "nfs"],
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
/// component, as `(pattern key, threat id)`. A protocol pattern suits a component with a data flow (into or out of
/// it) that uses one of its protocols, and also covers open threats on those flows.
pub fn suggest(
    component: &ArchComponent,
    threats: &[Threat],
    flows: &[Flow],
    linked: &HashSet<(String, Uuid)>,
) -> Vec<Suggestion> {
    let ty = component.fields.component_type.as_str();
    let id = component.audit.id;
    PATTERNS
        .iter()
        .filter_map(|p| {
            // The flows of the component this pattern is about.
            let own_flows: Vec<Uuid> = if p.protocols.is_empty() {
                Vec::new()
            } else {
                flows
                    .iter()
                    .filter(|f| f.fields.source_id == id || f.fields.target_id == id)
                    .filter(|f| {
                        f.fields
                            .protocol
                            .as_deref()
                            .is_some_and(|k| p.protocols.contains(&k))
                    })
                    .map(|f| f.audit.id)
                    .collect()
            };
            let suits = if p.protocols.is_empty() {
                p.component_types.contains(&ty)
            } else {
                !own_flows.is_empty()
            };
            if !suits {
                return None;
            }
            let threat_ids: Vec<Uuid> = threats
                .iter()
                .filter(|t| t.fields.status == ThreatStatus::Open)
                .filter(|t| p.categories.contains(&t.fields.category))
                .filter(|t| {
                    t.fields.targets.iter().any(|x| match x.kind {
                        TargetKind::Component => x.id == id,
                        TargetKind::Flow => own_flows.contains(&x.id),
                    })
                })
                .map(|t| t.audit.id)
                .filter(|tid| !linked.contains(&(p.key.to_owned(), *tid)))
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
            assert!(
                !p.categories.is_empty()
                    && (!p.component_types.is_empty() || !p.protocols.is_empty())
            );
            for k in p.protocols {
                assert!(
                    super::super::protocols::find(k).is_some(),
                    "{k} in {}",
                    p.key
                );
            }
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
