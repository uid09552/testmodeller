//! STRIDE rules that suggest candidate threats from the architecture.
//! See docs/specification/09-threat-modeling.md#stride-rules-ruleset-version-3.

use std::collections::{BTreeSet, HashSet};

use uuid::Uuid;

use super::arch::{crossing, layer, Architecture, CrossingDirection};
use super::protocols::{self, Protocol};
use super::services::{Exposure, ServicePurpose};
use super::stride::{class_of, ElementClass};
use super::{
    ArchComponent, ArchComponentType, ArchLayer, Asset, AuthState, CiaLevel, Classification,
    Criticality, Flow, FlowRelationship, RuleExplanation, StrideCategory, TargetKind, ThreatTarget,
    TriState,
};

/// Version of the ruleset; stored with every explanation.
/// Version 2 added `EOP-PUBLIC-PROCESS` and `REPUD-EXTERNAL`; version 3 added the protocol rules (`*-PROTO-*`, ADR 0067).
/// The keys of earlier versions are unchanged.
pub const RULESET_VERSION: i32 = 3;

/// Reminder added to every explanation.
pub const UNDOCUMENTED_IS_A_QUESTION: &str =
    "An undocumented control is a question to check, not a finding.";

/// A rule match that does not have a threat yet.
#[derive(Debug, Clone, PartialEq)]
pub struct Candidate {
    /// `<ruleId>:<component|flow>:<targetId>`.
    pub rule_key: String,
    /// STRIDE category.
    pub category: StrideCategory,
    /// Title.
    pub title: String,
    /// Scenario description.
    pub scenario: String,
    /// The target.
    pub target: ThreatTarget,
    /// Assets the match involves.
    pub asset_ids: Vec<Uuid>,
    /// Why it was suggested.
    pub explanation: RuleExplanation,
}

/// Result of applying the rules.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Suggestion {
    /// New candidates, in rule order then architecture order.
    pub candidates: Vec<Candidate>,
    /// Matches skipped because their rule key was used before.
    pub skipped: usize,
}

/// Builds a rule key.
pub fn rule_key(rule_id: &str, target: ThreatTarget) -> String {
    format!("{rule_id}:{}:{}", target.kind, target.id)
}

struct Match {
    target: ThreatTarget,
    title: String,
    scenario: String,
    facts: Vec<String>,
    asset_ids: Vec<Uuid>,
}

struct Rule {
    id: &'static str,
    name: &'static str,
    category: StrideCategory,
    missing: &'static str,
    recommendations: &'static [&'static str],
    find: fn(&Architecture) -> Vec<Match>,
}

/// Applies every rule. Matches whose key is in `used_keys` are skipped.
pub fn suggest(arch: &Architecture, used_keys: &HashSet<String>) -> Suggestion {
    let mut out = Suggestion::default();
    for rule in RULES {
        for m in (rule.find)(arch) {
            let key = rule_key(rule.id, m.target);
            if used_keys.contains(&key) {
                out.skipped += 1;
                continue;
            }
            out.candidates.push(Candidate {
                rule_key: key,
                category: rule.category,
                title: m.title,
                scenario: m.scenario,
                target: m.target,
                asset_ids: m.asset_ids,
                explanation: RuleExplanation {
                    rule_id: rule.id.to_owned(),
                    rule_version: RULESET_VERSION,
                    rule_name: rule.name.to_owned(),
                    facts: m.facts,
                    missing: vec![
                        rule.missing.to_owned(),
                        UNDOCUMENTED_IS_A_QUESTION.to_owned(),
                    ],
                    recommendations: rule
                        .recommendations
                        .iter()
                        .map(|r| (*r).to_owned())
                        .collect(),
                },
            });
        }
    }
    out
}

/// Control recommendations of a rule, for "Add as control".
pub fn recommendations(rule_id: &str) -> &'static [&'static str] {
    RULES
        .iter()
        .find(|r| r.id == rule_id)
        .map_or(&[], |r| r.recommendations)
}

const RULES: &[Rule] = &[
    Rule {
        id: "SPOOF-BOUNDARY-AUTH",
        name: "Unauthenticated flow into a more trusted zone",
        category: StrideCategory::Spoofing,
        missing: "Document the authentication method to confirm or dismiss.",
        recommendations: &[
            "Service authentication",
            "Authorization at the receiving component",
        ],
        find: spoof_boundary_auth,
    },
    Rule {
        id: "INFO-BOUNDARY-ENCRYPTION",
        name: "Sensitive data crosses a trust boundary without documented encryption",
        category: StrideCategory::InformationDisclosure,
        missing: "Document encryption in transit to confirm or dismiss.",
        recommendations: &[
            "Encryption in transit (TLS)",
            "Message-level encryption for sensitive fields",
        ],
        find: info_boundary_encryption,
    },
    Rule {
        id: "INFO-PUBLIC-SENSITIVE",
        name: "Internet-facing component handles confidential data",
        category: StrideCategory::InformationDisclosure,
        missing: "Document the authorization policy to confirm or dismiss.",
        recommendations: &[
            "Object-level authorization",
            "Tenant isolation",
            "Access logging and alerting",
        ],
        find: info_public_sensitive,
    },
    Rule {
        id: "TAMPER-DATASTORE",
        name: "Data store holds high-integrity data",
        category: StrideCategory::Tampering,
        missing: "Document write access and integrity protection to confirm or dismiss.",
        recommendations: &[
            "Least-privilege write access",
            "Integrity checks",
            "Protected backups",
        ],
        find: tamper_datastore,
    },
    Rule {
        id: "SPOOF-IDP",
        name: "Shared identity provider",
        category: StrideCategory::Spoofing,
        missing: "Document how the identity provider is protected to confirm or dismiss.",
        recommendations: &[
            "MFA for administrators",
            "Signing-key rotation",
            "Monitoring of authentication anomalies",
        ],
        find: spoof_idp,
    },
    Rule {
        id: "TAMPER-CICD",
        name: "Pipeline deploys to components",
        category: StrideCategory::Tampering,
        missing: "Document build integrity and deployment approvals to confirm or dismiss.",
        recommendations: &[
            "Signed build artifacts",
            "Protected branches and deployment approvals",
            "Secret scanning",
        ],
        find: tamper_cicd,
    },
    Rule {
        id: "DOS-PUBLIC",
        name: "Internet-facing component availability",
        category: StrideCategory::DenialOfService,
        missing: "Document rate limits and capacity to confirm or dismiss.",
        recommendations: &["Rate limiting and quotas", "CDN or WAF in front"],
        find: dos_public,
    },
    Rule {
        id: "EOP-PUBLIC-PROCESS",
        name: "Internet-facing process may grant more than intended",
        category: StrideCategory::ElevationOfPrivilege,
        missing: "Document how roles and permissions are checked to confirm or dismiss.",
        recommendations: &[
            "Authorization on every request",
            "Least-privilege runtime identity",
            "Separation of administrative functions",
        ],
        find: eop_public_process,
    },
    Rule {
        id: "REPUD-EXTERNAL",
        name: "External party sends data without a proof of origin",
        category: StrideCategory::Repudiation,
        missing:
            "Document how actions of the external party are logged or signed to confirm or dismiss.",
        recommendations: &[
            "Audit logging of external requests",
            "Signed requests or receipts",
        ],
        find: repud_external,
    },
    Rule {
        id: "REPUD-AUDIT",
        name: "Critical component without audit trail",
        category: StrideCategory::Repudiation,
        missing: "Document audit logging to confirm or dismiss.",
        recommendations: &["Audit logging of security-relevant actions"],
        find: repud_audit,
    },
    Rule {
        id: "INFO-PROTO-CLEARTEXT",
        name: "Cleartext protocol across a trust boundary",
        category: StrideCategory::InformationDisclosure,
        missing: "Document that the traffic is protected (for example by a VPN or TLS tunnel) to confirm or dismiss.",
        recommendations: &[
            "Encryption in transit (TLS)",
            "Replace the protocol with its encrypted variant",
        ],
        find: proto_cleartext,
    },
    Rule {
        id: "TAMPER-PROTO-CLEARTEXT",
        name: "Cleartext protocol across a trust boundary can be altered",
        category: StrideCategory::Tampering,
        missing: "Document integrity protection of the traffic to confirm or dismiss.",
        recommendations: &[
            "Encryption in transit (TLS)",
            "Message integrity (signing or MAC)",
        ],
        find: proto_cleartext,
    },
    Rule {
        id: "EOP-PROTO-ADMIN",
        name: "Remote administration reachable from a less trusted zone",
        category: StrideCategory::ElevationOfPrivilege,
        missing: "Document who may reach the administrative interface and how it is restricted to confirm or dismiss.",
        recommendations: &[
            "Management network or bastion for administration",
            "Key-only or multi-factor authentication for administrators",
            "Restrict by source address",
        ],
        find: proto_admin,
    },
    Rule {
        id: "SPOOF-PROTO-ADMIN",
        name: "Remote administration without documented authentication",
        category: StrideCategory::Spoofing,
        missing: "Document the authentication of the administrative protocol to confirm or dismiss.",
        recommendations: &[
            "Management network or bastion for administration",
            "Key-only or multi-factor authentication for administrators",
            "Restrict by source address",
        ],
        find: proto_admin_auth,
    },
    Rule {
        id: "EOP-ADMIN-SERVICE",
        name: "Administrative or debug service reachable from the internet or a partner",
        category: StrideCategory::ElevationOfPrivilege,
        missing: "Document how the service is restricted to confirm or dismiss.",
        recommendations: &[
            "Management network or bastion for administration",
            "Key-only or multi-factor authentication for administrators",
            "Restrict by source address",
        ],
        find: admin_service,
    },
    Rule {
        id: "SPOOF-PROTO-BROKER",
        name: "Message broker protocol without client authentication",
        category: StrideCategory::Spoofing,
        missing: "Document how clients authenticate to the broker to confirm or dismiss.",
        recommendations: &[
            "Client authentication (SASL, mTLS or credentials)",
            "Topic or queue ACLs",
            "Message signing",
        ],
        find: proto_broker,
    },
    Rule {
        id: "TAMPER-PROTO-BROKER",
        name: "Messages on a broker protocol without client authentication can be altered",
        category: StrideCategory::Tampering,
        missing: "Document write restrictions on topics and queues to confirm or dismiss.",
        recommendations: &[
            "Client authentication (SASL, mTLS or credentials)",
            "Topic or queue ACLs",
            "Message signing",
        ],
        find: proto_broker,
    },
    Rule {
        id: "INFO-PROTO-DIRECTORY",
        name: "Directory protocol without channel protection",
        category: StrideCategory::InformationDisclosure,
        missing: "Document that the channel is protected (LDAPS or StartTLS with signing) to confirm or dismiss.",
        recommendations: &[
            "LDAPS or StartTLS with signing",
            "No simple bind over cleartext",
        ],
        find: proto_directory,
    },
    Rule {
        id: "INFO-PROTO-FILESHARE",
        name: "File transfer protocol to another zone",
        category: StrideCategory::InformationDisclosure,
        missing: "Document how the transfer is protected to confirm or dismiss.",
        recommendations: &[
            "Signing and encryption of the share protocol",
            "Restrict by source address",
            "Prefer SFTP or HTTPS for transfers to partners",
        ],
        find: proto_fileshare,
    },
    Rule {
        id: "TAMPER-PROTO-FILESHARE",
        name: "File transfer protocol to another zone can be altered",
        category: StrideCategory::Tampering,
        missing: "Document integrity protection of the transfer to confirm or dismiss.",
        recommendations: &[
            "Signing and encryption of the share protocol",
            "Restrict by source address",
            "Prefer SFTP or HTTPS for transfers to partners",
        ],
        find: proto_fileshare,
    },
    Rule {
        id: "REPUD-PROTO-STATELESS",
        name: "Stateless protocol without integrity or authentication",
        category: StrideCategory::Repudiation,
        missing: "Document how senders are identified and messages protected to confirm or dismiss.",
        recommendations: &[
            "Integrity protection (signing, TLS or DTLS)",
            "Authenticated variant of the protocol",
            "Logging at the receiver",
        ],
        find: proto_stateless,
    },
    Rule {
        id: "TAMPER-PROTO-STATELESS",
        name: "Stateless protocol without integrity can be replayed or altered",
        category: StrideCategory::Tampering,
        missing: "Document integrity protection to confirm or dismiss.",
        recommendations: &[
            "Integrity protection (signing, TLS or DTLS)",
            "Authenticated variant of the protocol",
            "Logging at the receiver",
        ],
        find: proto_stateless,
    },
];

fn comp_target(c: &ArchComponent) -> ThreatTarget {
    ThreatTarget {
        kind: TargetKind::Component,
        id: c.audit.id,
    }
}

fn flow_target(f: &Flow) -> ThreatTarget {
    ThreatTarget {
        kind: TargetKind::Flow,
        id: f.audit.id,
    }
}

fn assets_where<'a>(
    arch: &'a Architecture,
    ids: &[Uuid],
    pred: impl Fn(&Asset) -> bool,
) -> Vec<&'a Asset> {
    ids.iter()
        .filter_map(|id| arch.asset(*id))
        .filter(|a| pred(a))
        .collect()
}

/// High confidentiality, or data classified restricted (ADR 0052).
fn conf_high(a: &Asset) -> bool {
    a.fields.confidentiality == Some(CiaLevel::High)
        || a.fields.classification == Some(Classification::Restricted)
}

fn integ_high(a: &Asset) -> bool {
    a.fields.integrity == Some(CiaLevel::High)
}

fn crossing_fact(arch: &Architecture, f: &Flow) -> String {
    let side = |id| {
        arch.component(id)
            .map_or_else(|| "?".to_owned(), |c| arch.describe_component(c))
    };
    format!(
        "crosses {} → {}",
        side(f.fields.source_id),
        side(f.fields.target_id)
    )
}

fn asset_facts(assets: &[&Asset], attr: &str) -> Vec<String> {
    assets
        .iter()
        .map(|a| {
            if attr == "confidentiality"
                && a.fields.classification == Some(Classification::Restricted)
            {
                format!("asset {}: classified restricted", a.fields.name)
            } else {
                format!("asset {}: {attr} high", a.fields.name)
            }
        })
        .collect()
}

fn spoof_boundary_auth(arch: &Architecture) -> Vec<Match> {
    arch.flows
        .iter()
        .filter(|f| {
            crossing(arch, f).direction == Some(CrossingDirection::IntoMoreTrusted)
                && f.fields.auth_state() != AuthState::Documented
        })
        .map(|f| {
            let name = arch.flow_name(f);
            Match {
                target: flow_target(f),
                title: format!("Spoofed caller on {name}"),
                scenario: format!(
                    "A caller from a less trusted zone impersonates the source of {name}, because no authentication of the flow is documented."
                ),
                facts: vec![
                    crossing_fact(arch, f),
                    format!("authentication: {}", auth_text(f)),
                ],
                asset_ids: f.fields.asset_ids.clone(),
            }
        })
        .collect()
}

fn auth_text(f: &Flow) -> &'static str {
    match f.fields.auth_state() {
        AuthState::None => "none",
        AuthState::Unknown => "unknown",
        AuthState::Documented => "documented",
    }
}

fn info_boundary_encryption(arch: &Architecture) -> Vec<Match> {
    arch.flows
        .iter()
        .filter_map(|f| {
            if !crossing(arch, f).crosses || f.fields.encrypted == TriState::Yes {
                return None;
            }
            let sensitive = assets_where(arch, &f.fields.asset_ids, conf_high);
            if sensitive.is_empty() {
                return None;
            }
            let name = arch.flow_name(f);
            let mut facts = vec![
                crossing_fact(arch, f),
                format!("encrypted in transit: {}", f.fields.encrypted),
            ];
            facts.extend(asset_facts(&sensitive, "confidentiality"));
            Some(Match {
                target: flow_target(f),
                title: format!("Interception of confidential data on {name}"),
                scenario: format!(
                    "An attacker on the network path of {name} reads confidential data in transit."
                ),
                facts,
                asset_ids: sensitive.iter().map(|a| a.audit.id).collect(),
            })
        })
        .collect()
}

fn info_public_sensitive(arch: &Architecture) -> Vec<Match> {
    arch.components
        .iter()
        .filter(|c| c.fields.internet_facing)
        .filter_map(|c| {
            let sensitive = assets_where(arch, &c.fields.asset_ids, conf_high);
            if sensitive.is_empty() {
                return None;
            }
            let mut facts = vec![format!("{} is internet-facing", c.fields.name)];
            facts.extend(asset_facts(&sensitive, "confidentiality"));
            Some(Match {
                target: comp_target(c),
                title: format!("Unauthorized data access via {}", c.fields.name),
                scenario: format!(
                    "A user reaches {} from the internet and retrieves data they are not entitled to, e.g. by manipulating a record identifier.",
                    c.fields.name
                ),
                facts,
                asset_ids: sensitive.iter().map(|a| a.audit.id).collect(),
            })
        })
        .collect()
}

fn tamper_datastore(arch: &Architecture) -> Vec<Match> {
    arch.components
        .iter()
        .filter(|c| layer(c.fields.component_type) == ArchLayer::Data)
        .filter_map(|c| {
            let assets = assets_where(arch, &c.fields.asset_ids, integ_high);
            if assets.is_empty() {
                return None;
            }
            let mut facts = vec![format!("{} is a data store ({})", c.fields.name, c.fields.component_type)];
            facts.extend(asset_facts(&assets, "integrity"));
            Some(Match {
                target: comp_target(c),
                title: format!("Unauthorized modification of data in {}", c.fields.name),
                scenario: format!(
                    "Someone with access to {} alters data whose integrity matters, without the change being prevented or detected.",
                    c.fields.name
                ),
                facts,
                asset_ids: assets.iter().map(|a| a.audit.id).collect(),
            })
        })
        .collect()
}

fn spoof_idp(arch: &Architecture) -> Vec<Match> {
    arch.components
        .iter()
        .filter(|c| c.fields.component_type == ArchComponentType::IdentityProvider)
        .filter_map(|idp| {
            let dependants: BTreeSet<String> = arch
                .flows
                .iter()
                .filter(|f| {
                    f.fields.target_id == idp.audit.id
                        && f.fields.relationship == FlowRelationship::AuthenticatesThrough
                })
                .filter_map(|f| arch.component(f.fields.source_id))
                .map(|c| c.fields.name.clone())
                .collect();
            if dependants.len() < 2 {
                return None;
            }
            let list = dependants.into_iter().collect::<Vec<_>>().join(", ");
            Some(Match {
                target: comp_target(idp),
                title: format!("Identity provider compromise affects dependants of {}", idp.fields.name),
                scenario: format!(
                    "An attacker who compromises {} can impersonate users of every component that authenticates through it: {list}.",
                    idp.fields.name
                ),
                facts: vec![
                    format!("{} is an identity provider", idp.fields.name),
                    format!("dependants: {list}"),
                ],
                asset_ids: idp.fields.asset_ids.clone(),
            })
        })
        .collect()
}

fn tamper_cicd(arch: &Architecture) -> Vec<Match> {
    arch.components
        .iter()
        .filter(|c| c.fields.component_type == ArchComponentType::CicdPipeline)
        .filter_map(|p| {
            let targets: BTreeSet<String> = arch
                .flows
                .iter()
                .filter(|f| {
                    f.fields.source_id == p.audit.id && f.fields.relationship == FlowRelationship::Deploys
                })
                .filter_map(|f| arch.component(f.fields.target_id))
                .map(|c| c.fields.name.clone())
                .collect();
            if targets.is_empty() {
                return None;
            }
            let list = targets.into_iter().collect::<Vec<_>>().join(", ");
            Some(Match {
                target: comp_target(p),
                title: format!("Build or deployment integrity of {}", p.fields.name),
                scenario: format!(
                    "An attacker who can change what {} builds or deploys ships malicious code to {list}.",
                    p.fields.name
                ),
                facts: vec![
                    format!("{} is a CI/CD pipeline", p.fields.name),
                    format!("deploys to: {list}"),
                ],
                asset_ids: p.fields.asset_ids.clone(),
            })
        })
        .collect()
}

fn dos_public(arch: &Architecture) -> Vec<Match> {
    arch.components
        .iter()
        .filter(|c| c.fields.internet_facing)
        .map(|c| Match {
            target: comp_target(c),
            title: format!("Denial of service against {}", c.fields.name),
            scenario: format!(
                "An attacker floods {} from the internet until legitimate users cannot use it.",
                c.fields.name
            ),
            facts: vec![format!("{} is internet-facing", c.fields.name)],
            asset_ids: vec![],
        })
        .collect()
}

fn eop_public_process(arch: &Architecture) -> Vec<Match> {
    arch.components
        .iter()
        .filter(|c| c.fields.internet_facing && class_of(c.fields.component_type) == ElementClass::Process)
        .map(|c| Match {
            target: comp_target(c),
            title: format!("Elevation of privilege through {}", c.fields.name),
            scenario: format!(
                "A user of {} performs actions that are reserved for a more privileged role, for example by calling an administrative function directly.",
                c.fields.name
            ),
            facts: vec![
                format!("{} is internet-facing", c.fields.name),
                format!("{} runs code ({})", c.fields.name, c.fields.component_type),
            ],
            asset_ids: c.fields.asset_ids.clone(),
        })
        .collect()
}

fn repud_external(arch: &Architecture) -> Vec<Match> {
    arch.components
        .iter()
        .filter(|c| class_of(c.fields.component_type) == ElementClass::ExternalEntity)
        .filter(|c| arch.flows.iter().any(|f| f.fields.source_id == c.audit.id))
        .map(|c| Match {
            target: comp_target(c),
            title: format!("{} denies what it sent", c.fields.name),
            scenario: format!(
                "{} sends a request or a message and later denies it, and nothing in the system proves otherwise.",
                c.fields.name
            ),
            facts: vec![
                format!("{} is an external party", c.fields.name),
                "it is the source of at least one data flow".to_owned(),
            ],
            asset_ids: c.fields.asset_ids.clone(),
        })
        .collect()
}

fn repud_audit(arch: &Architecture) -> Vec<Match> {
    arch.components
        .iter()
        .filter(|c| matches!(c.fields.criticality, Some(Criticality::High | Criticality::Critical)))
        .filter(|c| {
            !arch.flows.iter().any(|f| {
                f.fields.source_id == c.audit.id
                    && f.fields.relationship == FlowRelationship::SendsData
                    && arch
                        .component(f.fields.target_id)
                        .is_some_and(|t| t.fields.component_type == ArchComponentType::AuditService)
            })
        })
        .map(|c| Match {
            target: comp_target(c),
            title: format!("Actions on {} cannot be traced", c.fields.name),
            scenario: format!(
                "A user performs a security-relevant action on {} and later denies it, because no audit trail is documented.",
                c.fields.name
            ),
            facts: vec![
                format!("{} has criticality {}", c.fields.name, c.fields.criticality.map_or("?", |x| x.as_str())),
                "no sends-data flow to an audit service".to_owned(),
            ],
            asset_ids: vec![],
        })
        .collect()
}

// ---- protocol rules (ruleset version 3, ADR 0067) ----

const BROKERS: &[&str] = &[
    "amqp",
    "amqps",
    "mqtt",
    "mqtts",
    "kafka",
    "kafka-tls",
    "kafka-sasl",
];
const FILE_SHARES: &[&str] = &["smb", "nfs", "ftp", "ftps"];
const STATELESS: &[&str] = &["syslog", "snmpv2", "dns"];

fn protocol_fact(f: &Flow, p: &Protocol) -> String {
    let port = f
        .fields
        .port
        .or(p.default_port)
        .map_or_else(String::new, |n| format!(" on port {n}"));
    let version = f
        .fields
        .protocol_version
        .as_deref()
        .map_or_else(String::new, |v| format!(" {v}"));
    format!(
        "protocol {}{version}{port}: {} by itself, {}",
        p.name,
        if p.encrypts {
            "encrypts"
        } else {
            "does not encrypt"
        },
        if p.authenticates {
            "authenticates"
        } else {
            "does not authenticate"
        }
    )
}

/// Flows whose catalogue protocol satisfies `pred`, with the match built by `build`.
fn proto_flows(
    arch: &Architecture,
    pred: impl Fn(&Flow, &Protocol) -> bool,
    title: impl Fn(&str, &Protocol) -> String,
    scenario: impl Fn(&str, &Protocol) -> String,
) -> Vec<Match> {
    arch.flows
        .iter()
        .filter_map(|f| {
            let p = protocols::info(f.fields.protocol.as_deref())?;
            if !pred(f, p) {
                return None;
            }
            let name = arch.flow_name(f);
            let mut facts = vec![
                protocol_fact(f, p),
                format!("encrypted in transit: {}", f.fields.encrypted),
            ];
            if crossing(arch, f).crosses {
                facts.push(crossing_fact(arch, f));
            }
            Some(Match {
                target: flow_target(f),
                title: title(&name, p),
                scenario: scenario(&name, p),
                facts,
                asset_ids: f.fields.asset_ids.clone(),
            })
        })
        .collect()
}

fn proto_cleartext(arch: &Architecture) -> Vec<Match> {
    proto_flows(
        arch,
        |f, p| crossing(arch, f).crosses && !p.encrypts && f.fields.encrypted != TriState::Yes,
        |n, p| {
            format!(
                "{} traffic on {n} crosses a trust boundary in cleartext",
                p.name
            )
        },
        |n, p| {
            format!("An attacker on the network path of {n} reads or alters {} traffic, which is not encrypted by the protocol.", p.name)
        },
    )
}

fn proto_admin(arch: &Architecture) -> Vec<Match> {
    proto_flows(
        arch,
        |f, p| p.admin && crossing(arch, f).direction == Some(CrossingDirection::IntoMoreTrusted),
        |n, p| {
            format!(
                "{} administration reachable over {n} from a less trusted zone",
                p.name
            )
        },
        |n, p| {
            format!(
                "An attacker who reaches {} on the target through {n} gains control of it.",
                p.name
            )
        },
    )
}

fn proto_admin_auth(arch: &Architecture) -> Vec<Match> {
    proto_flows(
        arch,
        |f, p| {
            p.admin && crossing(arch, f).crosses && f.fields.auth_state() != AuthState::Documented
        },
        |n, p| format!("{} on {n} without documented authentication", p.name),
        |n, p| {
            format!(
                "Someone presents themselves as an administrator over {} on {n}.",
                p.name
            )
        },
    )
}

fn proto_broker(arch: &Architecture) -> Vec<Match> {
    proto_flows(
        arch,
        |f, p| {
            BROKERS.contains(&p.key)
                && !p.authenticates
                && f.fields.auth_state() != AuthState::Documented
        },
        |n, p| format!("{} client on {n} is not authenticated", p.name),
        |n, p| {
            format!(
                "A client that is not authenticated publishes or subscribes through {n} using {}.",
                p.name
            )
        },
    )
}

fn proto_directory(arch: &Architecture) -> Vec<Match> {
    proto_flows(
        arch,
        |f, p| p.key == "ldap" && f.fields.encrypted != TriState::Yes,
        |n, _| format!("Credentials on {n} can be read from an unprotected directory channel"),
        |n, _| {
            format!("An attacker on the network path of {n} captures a simple bind and the directory data.")
        },
    )
}

fn proto_fileshare(arch: &Architecture) -> Vec<Match> {
    proto_flows(
        arch,
        |f, p| FILE_SHARES.contains(&p.key) && crossing(arch, f).crosses,
        |n, p| format!("{} used across a trust boundary on {n}", p.name),
        |n, p| {
            format!("An attacker relays, reads or alters {} traffic on {n}, or reaches shares that were meant to stay inside.", p.name)
        },
    )
}

fn proto_stateless(arch: &Architecture) -> Vec<Match> {
    proto_flows(
        arch,
        |f, p| {
            STATELESS.contains(&p.key)
                && !p.encrypts
                && !p.authenticates
                && f.fields.encrypted != TriState::Yes
        },
        |n, p| {
            format!(
                "{} on {n} has no integrity or sender authentication",
                p.name
            )
        },
        |n, p| {
            format!("An attacker replays, forges or alters {} messages on {n}, and the sender cannot be proven.", p.name)
        },
    )
}

/// An admin or debug service that the internet or a partner can reach.
fn admin_service(arch: &Architecture) -> Vec<Match> {
    arch.services
        .iter()
        .filter(|s| {
            matches!(s.fields.purpose, ServicePurpose::Admin | ServicePurpose::Debug)
                && matches!(s.fields.exposure, Exposure::Internet | Exposure::Partner)
        })
        .filter_map(|s| {
            let c = arch.component(s.fields.component_id)?;
            let port = s.fields.port.map_or_else(String::new, |p| format!(":{p}"));
            Some(Match {
                target: comp_target(c),
                title: format!("{} ({}) on {} is reachable from outside", s.fields.name, s.fields.purpose, c.fields.name),
                scenario: format!(
                    "An attacker reaches the {} service {}{port} of {} from the {} and uses it to take control.",
                    s.fields.purpose, s.fields.name, c.fields.name, s.fields.exposure
                ),
                facts: vec![
                    format!("service {} on {} is {}, exposed to {}", s.fields.name, c.fields.name, s.fields.purpose, s.fields.exposure),
                    format!("authentication: {}", s.fields.authentication),
                ],
                asset_ids: vec![],
            })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::super::testutil::*;
    use super::*;

    fn ids(s: &Suggestion) -> Vec<&str> {
        s.candidates
            .iter()
            .map(|c| c.explanation.rule_id.as_str())
            .collect()
    }

    fn none() -> HashSet<String> {
        HashSet::new()
    }

    /// Web app (Internet 0) → Customer API (Internal 3).
    fn boundary() -> (Architecture, Uuid) {
        let mut a = Architecture::default();
        let z0 = zone(&mut a, "Internet", 0);
        let z3 = zone(&mut a, "Internal", 3);
        let w = component(&mut a, "Web app", ArchComponentType::WebFrontend, Some(z0));
        let api = component(&mut a, "Customer API", ArchComponentType::Api, Some(z3));
        let f = flow(&mut a, w, api);
        (a, f)
    }

    #[test]
    fn unauthenticated_boundary_crossing_is_spoofing_on_the_flow() {
        let (a, f) = boundary();
        let s = suggest(&a, &none());
        assert_eq!(ids(&s), ["SPOOF-BOUNDARY-AUTH"]);
        let c = &s.candidates[0];
        assert_eq!(c.category, StrideCategory::Spoofing);
        assert_eq!(
            c.target,
            ThreatTarget {
                kind: TargetKind::Flow,
                id: f
            }
        );
        assert_eq!(
            c.explanation.rule_name,
            "Unauthenticated flow into a more trusted zone"
        );
        assert_eq!(
            c.explanation.facts,
            [
                "crosses Web app (Internet, trust 0) → Customer API (Internal, trust 3)",
                "authentication: unknown"
            ]
        );
        assert_eq!(
            c.explanation.missing[0],
            "Document the authentication method to confirm or dismiss."
        );
        assert_eq!(c.explanation.missing[1], UNDOCUMENTED_IS_A_QUESTION);
        assert_eq!(c.explanation.rule_version, RULESET_VERSION);
    }

    #[test]
    fn documented_auth_or_outbound_crossing_is_not_spoofing() {
        let (mut a, _) = boundary();
        a.flows[0].fields.authentication = "OAuth2 bearer".into();
        assert!(suggest(&a, &none()).candidates.is_empty());
        let (mut a, _) = boundary();
        let f = &mut a.flows[0].fields;
        std::mem::swap(&mut f.source_id, &mut f.target_id);
        assert!(!ids(&suggest(&a, &none())).contains(&"SPOOF-BOUNDARY-AUTH"));
    }

    #[test]
    fn unencrypted_crossing_with_sensitive_data_is_disclosure() {
        let (mut a, f) = boundary();
        a.flows[0].fields.authentication = "mTLS".into();
        let rec = asset(&mut a, "Customer records", Some(CiaLevel::High), None);
        a.flows[0].fields.asset_ids = vec![rec];
        let s = suggest(&a, &none());
        assert_eq!(ids(&s), ["INFO-BOUNDARY-ENCRYPTION"]);
        assert_eq!(s.candidates[0].target.id, f);
        assert_eq!(s.candidates[0].asset_ids, [rec]);
        a.flows[0].fields.encrypted = TriState::Yes;
        assert!(suggest(&a, &none()).candidates.is_empty());
    }

    #[test]
    fn internet_facing_with_sensitive_asset_is_unauthorized_access_and_dos() {
        let mut a = Architecture::default();
        let c = component(&mut a, "Customer API", ArchComponentType::Api, None);
        a.components[0].fields.internet_facing = true;
        let rec = asset(&mut a, "Customer records", Some(CiaLevel::High), None);
        a.components[0].fields.asset_ids = vec![rec];
        let s = suggest(&a, &none());
        assert_eq!(
            ids(&s),
            ["INFO-PUBLIC-SENSITIVE", "DOS-PUBLIC", "EOP-PUBLIC-PROCESS"]
        );
        assert_eq!(
            s.candidates[0].title,
            "Unauthorized data access via Customer API"
        );
        assert!(s.candidates.iter().all(|x| x.target.id == c));
    }

    #[test]
    fn data_store_with_high_integrity_asset_is_tampering() {
        let mut a = Architecture::default();
        component(
            &mut a,
            "Orders DB",
            ArchComponentType::RelationalDatabase,
            None,
        );
        let o = asset(&mut a, "Orders", None, Some(CiaLevel::High));
        a.components[0].fields.asset_ids = vec![o];
        assert_eq!(ids(&suggest(&a, &none())), ["TAMPER-DATASTORE"]);
        a.components[0].fields.component_type = ArchComponentType::Service;
        assert!(suggest(&a, &none()).candidates.is_empty());
    }

    #[test]
    fn shared_identity_provider_names_dependants() {
        let mut a = Architecture::default();
        let idp = component(&mut a, "IdP", ArchComponentType::IdentityProvider, None);
        let w = component(&mut a, "Web app", ArchComponentType::WebFrontend, None);
        let adm = component(&mut a, "Admin portal", ArchComponentType::WebFrontend, None);
        flow_rel(&mut a, w, idp, FlowRelationship::AuthenticatesThrough);
        assert!(suggest(&a, &none()).candidates.is_empty());
        flow_rel(&mut a, adm, idp, FlowRelationship::AuthenticatesThrough);
        let s = suggest(&a, &none());
        assert_eq!(ids(&s), ["SPOOF-IDP"]);
        assert!(s.candidates[0]
            .explanation
            .facts
            .contains(&"dependants: Admin portal, Web app".to_owned()));
    }

    #[test]
    fn pipeline_with_deploy_flow_is_tampering() {
        let mut a = Architecture::default();
        let p = component(&mut a, "Pipeline", ArchComponentType::CicdPipeline, None);
        let s = component(&mut a, "Order service", ArchComponentType::Service, None);
        flow_rel(&mut a, p, s, FlowRelationship::Calls);
        assert!(suggest(&a, &none()).candidates.is_empty());
        flow_rel(&mut a, p, s, FlowRelationship::Deploys);
        assert_eq!(ids(&suggest(&a, &none())), ["TAMPER-CICD"]);
    }

    #[test]
    fn critical_component_without_audit_flow_is_repudiation() {
        let mut a = Architecture::default();
        let c = component(&mut a, "Payments", ArchComponentType::Service, None);
        a.components[0].fields.criticality = Some(Criticality::High);
        assert_eq!(ids(&suggest(&a, &none())), ["REPUD-AUDIT"]);
        let au = component(&mut a, "Audit", ArchComponentType::AuditService, None);
        flow_rel(&mut a, c, au, FlowRelationship::SendsData);
        assert!(suggest(&a, &none()).candidates.is_empty());
    }

    #[test]
    fn used_keys_are_skipped_including_dismissed_and_deleted() {
        let (a, _) = boundary();
        let first = suggest(&a, &none());
        let used: HashSet<String> = first
            .candidates
            .iter()
            .map(|c| c.rule_key.clone())
            .collect();
        let second = suggest(&a, &used);
        assert!(second.candidates.is_empty());
        assert_eq!(second.skipped, 1);
    }

    #[test]
    fn recommendations_by_rule() {
        assert_eq!(recommendations("SPOOF-BOUNDARY-AUTH").len(), 2);
        assert!(recommendations("NOPE").is_empty());
    }

    #[test]
    fn version_two_rules_cover_elevation_and_external_repudiation() {
        let mut a = Architecture::default();
        let api = component(&mut a, "Public API", ArchComponentType::Api, None);
        a.components[0].fields.internet_facing = true;
        let user = component(&mut a, "Customer", ArchComponentType::HumanUser, None);
        flow(&mut a, user, api);
        let s = suggest(&a, &none());
        let eop = s
            .candidates
            .iter()
            .find(|c| c.explanation.rule_id == "EOP-PUBLIC-PROCESS")
            .unwrap();
        assert_eq!(eop.category, StrideCategory::ElevationOfPrivilege);
        assert_eq!(eop.target.id, api);
        assert_eq!(eop.explanation.rule_version, RULESET_VERSION);
        let rep = s
            .candidates
            .iter()
            .find(|c| c.explanation.rule_id == "REPUD-EXTERNAL")
            .unwrap();
        assert_eq!(rep.category, StrideCategory::Repudiation);
        assert_eq!(rep.target.id, user);
        // A key that was used is never suggested again, and version 1 keys keep their shape.
        let used: HashSet<String> = s.candidates.iter().map(|c| c.rule_key.clone()).collect();
        assert!(suggest(&a, &used).candidates.is_empty());
        assert_eq!(eop.rule_key, format!("EOP-PUBLIC-PROCESS:component:{api}"));
    }

    #[test]
    fn restricted_data_counts_as_high_confidentiality() {
        let mut a = Architecture::default();
        component(&mut a, "Customer API", ArchComponentType::Api, None);
        a.components[0].fields.internet_facing = true;
        let rec = asset(&mut a, "Customer records", None, None);
        a.components[0].fields.asset_ids = vec![rec];
        assert!(!ids(&suggest(&a, &none())).contains(&"INFO-PUBLIC-SENSITIVE"));
        a.assets[0].fields.classification = Some(Classification::Restricted);
        let s = suggest(&a, &none());
        let c = s
            .candidates
            .iter()
            .find(|c| c.explanation.rule_id == "INFO-PUBLIC-SENSITIVE")
            .unwrap();
        assert!(c
            .explanation
            .facts
            .iter()
            .any(|f| f.contains("classified restricted")));
    }

    // ---- protocol rules (version 3) ----

    fn with_protocol(p: &str) -> Architecture {
        let (mut a, _) = boundary();
        a.flows[0].fields.protocol = Some(p.into());
        a.flows[0].fields.authentication = "mTLS".into();
        a
    }

    fn proto_ids(a: &Architecture) -> Vec<String> {
        let s = suggest(a, &none());
        s.candidates
            .iter()
            .map(|c| c.explanation.rule_id.clone())
            .filter(|id| id.contains("-PROTO-") || id == "EOP-ADMIN-SERVICE")
            .collect()
    }

    #[test]
    fn cleartext_protocol_across_a_boundary_is_disclosure_and_tampering() {
        let a = with_protocol("http");
        assert_eq!(
            proto_ids(&a),
            ["INFO-PROTO-CLEARTEXT", "TAMPER-PROTO-CLEARTEXT"]
        );
        let c = &suggest(&a, &none()).candidates[0];
        assert!(c
            .explanation
            .facts
            .iter()
            .any(|f| f.contains("HTTP") && f.contains("does not encrypt")));
        assert_eq!(c.explanation.rule_version, 3);
        // Negative: an encrypting protocol, an explicit tunnel, or no boundary.
        assert!(proto_ids(&with_protocol("https")).is_empty());
        let mut tunnelled = with_protocol("http");
        tunnelled.flows[0].fields.encrypted = TriState::Yes;
        assert!(proto_ids(&tunnelled).is_empty());
        let mut inside = with_protocol("http");
        inside.components[0].fields.zone_id = inside.components[1].fields.zone_id;
        assert!(proto_ids(&inside).is_empty());
    }

    #[test]
    fn remote_administration_from_a_less_trusted_zone_is_elevation() {
        let a = with_protocol("ssh");
        assert_eq!(proto_ids(&a), ["EOP-PROTO-ADMIN"]);
        let mut open_auth = with_protocol("rdp");
        open_auth.flows[0].fields.authentication = "unknown".into();
        assert_eq!(
            proto_ids(&open_auth),
            ["EOP-PROTO-ADMIN", "SPOOF-PROTO-ADMIN"]
        );
        // Negative: not an admin protocol, or going towards a less trusted zone.
        assert!(proto_ids(&with_protocol("https")).is_empty());
        let mut out = with_protocol("ssh");
        out.flows[0].fields.source_id = out.components[1].audit.id;
        out.flows[0].fields.target_id = out.components[0].audit.id;
        assert!(proto_ids(&out).is_empty());
    }

    #[test]
    fn broker_protocol_without_client_authentication_is_spoofing_and_tampering() {
        let mut a = with_protocol("mqtt");
        a.flows[0].fields.authentication = "unknown".into();
        a.flows[0].fields.encrypted = TriState::Yes;
        assert_eq!(proto_ids(&a), ["SPOOF-PROTO-BROKER", "TAMPER-PROTO-BROKER"]);
        // Negative: documented authentication, or a protocol that authenticates by itself.
        let mut documented = with_protocol("mqtt");
        documented.flows[0].fields.encrypted = TriState::Yes;
        assert!(proto_ids(&documented).is_empty());
        let mut sasl = with_protocol("kafka-sasl");
        sasl.flows[0].fields.authentication = "unknown".into();
        assert!(proto_ids(&sasl).is_empty());
    }

    #[test]
    fn ldap_without_channel_protection_is_disclosure() {
        let mut a = with_protocol("ldap");
        a.components[0].fields.zone_id = a.components[1].fields.zone_id;
        assert_eq!(proto_ids(&a), ["INFO-PROTO-DIRECTORY"]);
        a.flows[0].fields.encrypted = TriState::Yes;
        assert!(proto_ids(&a).is_empty());
        assert!(proto_ids(&with_protocol("ldaps")).is_empty());
    }

    #[test]
    fn file_sharing_across_a_boundary_is_disclosure_and_tampering() {
        let mut smb = with_protocol("smb");
        smb.flows[0].fields.encrypted = TriState::Yes;
        assert_eq!(
            proto_ids(&smb),
            ["INFO-PROTO-FILESHARE", "TAMPER-PROTO-FILESHARE"]
        );
        let mut inside = with_protocol("smb");
        inside.components[0].fields.zone_id = inside.components[1].fields.zone_id;
        assert!(proto_ids(&inside).is_empty());
        assert!(proto_ids(&with_protocol("sftp")).is_empty());
    }

    #[test]
    fn stateless_protocols_without_integrity_are_repudiation_and_tampering() {
        let mut a = with_protocol("syslog");
        a.components[0].fields.zone_id = a.components[1].fields.zone_id;
        assert_eq!(
            proto_ids(&a),
            ["REPUD-PROTO-STATELESS", "TAMPER-PROTO-STATELESS"]
        );
        assert!(proto_ids(&with_protocol("syslog-tls")).is_empty());
    }

    #[test]
    fn custom_and_unknown_protocols_never_match() {
        assert!(proto_ids(&with_protocol("custom")).is_empty());
        assert!(proto_ids(&with_protocol("not-in-the-catalogue")).is_empty());
    }

    #[test]
    fn an_exposed_admin_service_is_elevation_on_its_component() {
        use super::super::services::{Service, ServiceFields};
        let (mut a, _) = boundary();
        let api = a.components[1].audit.id;
        let svc = |exposure, purpose| Service {
            audit: audit(),
            provenance: super::super::Provenance::default(),
            fields: ServiceFields {
                component_id: api,
                name: "console".into(),
                protocol: Some("https".into()),
                protocol_text: None,
                port: Some(8443),
                exposure,
                authentication: "none".into(),
                purpose,
            },
        };
        a.services
            .push(svc(Exposure::Internet, ServicePurpose::Admin));
        let s = suggest(&a, &none());
        let c = s
            .candidates
            .iter()
            .find(|c| c.explanation.rule_id == "EOP-ADMIN-SERVICE")
            .unwrap();
        assert_eq!(
            (c.category, c.target.kind),
            (StrideCategory::ElevationOfPrivilege, TargetKind::Component)
        );
        // Negative: the same service on the management network, or a business service on the internet.
        a.services[0].fields.exposure = Exposure::Management;
        assert!(proto_ids(&a).is_empty());
        a.services[0].fields = svc(Exposure::Internet, ServicePurpose::Business).fields;
        assert!(proto_ids(&a).is_empty());
    }
}
