//! Architecture tasks (09-threat-modeling.md, "Architecture tasks"): best-practice items that follow from the
//! type of a component and from its flows, such as "put the database in an internal zone". Rules live in code,
//! are versioned, and a task is done when the architecture satisfies its rule. A task can be dismissed with a reason.

use uuid::Uuid;

use super::arch::{layer, Architecture};
use super::{
    ArchComponent, ArchComponentType as T, ArchLayer, AuthState, Flow, TriState, ZoneKind,
};

/// Version of the rules. A rule id is never reused for another meaning.
pub const TASK_RULESET_VERSION: u32 = 1;

/// One rule.
pub struct TaskRule {
    /// Stable id.
    pub id: &'static str,
    /// What to do.
    pub title: &'static str,
    /// Why, and how.
    pub hint: &'static str,
    applies: fn(&ArchComponent) -> bool,
    done: fn(&Architecture, &ArchComponent) -> bool,
}

fn ty(c: &ArchComponent) -> T {
    c.fields.component_type
}
fn is_data(c: &ArchComponent) -> bool {
    layer(ty(c)) == ArchLayer::Data
}

/// Flows that touch the component.
fn flows_of<'a>(a: &'a Architecture, c: &ArchComponent) -> Vec<&'a Flow> {
    let id = c.audit.id;
    a.flows
        .iter()
        .filter(|f| f.fields.source_id == id || f.fields.target_id == id)
        .collect()
}

/// The other end of every flow of the component has one of these types.
fn linked_to(a: &Architecture, c: &ArchComponent, types: &[T]) -> bool {
    let id = c.audit.id;
    flows_of(a, c).iter().any(|f| {
        let other = if f.fields.source_id == id {
            f.fields.target_id
        } else {
            f.fields.source_id
        };
        a.components
            .iter()
            .any(|x| x.audit.id == other && types.contains(&ty(x)))
    })
}

fn inbound<'a>(a: &'a Architecture, c: &ArchComponent) -> Vec<&'a Flow> {
    a.flows
        .iter()
        .filter(|f| {
            f.fields.target_id == c.audit.id
                || (f.fields.bidirectional && f.fields.source_id == c.audit.id)
        })
        .collect()
}

/// The rules.
pub const RULES: &[TaskRule] = &[
    TaskRule {
        id: "DATA-ZONE",
        title: "Put the data store in an internal or restricted-data zone",
        hint: "Data stores should not share a zone with the internet or partners.",
        applies: is_data,
        done: |a, c| {
            a.zone_of(c)
                .is_some_and(|z| matches!(z.fields.kind, ZoneKind::Internal | ZoneKind::RestrictedData))
        },
    },
    TaskRule {
        id: "DATA-NOT-PUBLIC",
        title: "Do not expose the data store to the internet",
        hint: "Reach it through a service or an API, never directly.",
        applies: is_data,
        done: |_, c| !c.fields.internet_facing,
    },
    TaskRule {
        id: "DATA-FLOWS-ENCRYPTION",
        title: "Document encryption in transit for every flow of the data store",
        hint: "Set encrypted to yes or no on each flow, so a gap is a decision.",
        applies: is_data,
        done: |a, c| flows_of(a, c).iter().all(|f| f.fields.encrypted != TriState::Unknown),
    },
    TaskRule {
        id: "DB-BACKUP",
        title: "Add a backup for the database",
        hint: "Draw the backup component and the flow that feeds it.",
        applies: |c| ty(c) == T::RelationalDatabase,
        done: |a, c| linked_to(a, c, &[T::Backup]),
    },
    TaskRule {
        id: "API-CALLERS",
        title: "Draw who calls the API and document their authentication",
        hint: "Every inbound flow needs a documented authentication, or an explicit none.",
        applies: |c| matches!(ty(c), T::Api | T::ApiGateway),
        done: |a, c| {
            let i = inbound(a, c);
            !i.is_empty() && i.iter().all(|f| f.fields.auth_state() != AuthState::Unknown)
        },
    },
    TaskRule {
        id: "API-GATEWAY",
        title: "Put an API gateway in front of the internet-facing API",
        hint: "Authentication, rate limiting and request validation belong at one entry point.",
        applies: |c| ty(c) == T::Api && c.fields.internet_facing,
        done: |a, c| {
            a.flows
                .iter()
                .any(|f| f.fields.target_id == c.audit.id && a.components.iter().any(|x| x.audit.id == f.fields.source_id && ty(x) == T::ApiGateway))
        },
    },
    TaskRule {
        id: "ENTRY-IDENTITY",
        title: "Connect the internet-facing component to an identity provider",
        hint: "Sign-in should come from one identity provider, not from each component.",
        applies: |c| c.fields.internet_facing && matches!(ty(c), T::WebFrontend | T::MobileApp | T::Api | T::ApiGateway),
        done: |a, c| linked_to(a, c, &[T::IdentityProvider, T::AuthorizationService]),
    },
    TaskRule {
        id: "SECRETS",
        title: "Fetch secrets from a secrets manager",
        hint: "Draw the flow to the secrets manager so credentials stay out of code and configuration.",
        applies: |c| matches!(ty(c), T::Service | T::Worker | T::Api | T::ServerlessFunction | T::Scheduler),
        done: |a, c| linked_to(a, c, &[T::SecretsManager, T::KeyManagement]),
    },
    TaskRule {
        id: "AUDIT",
        title: "Send audit events to an audit service",
        hint: "Sign-ins and changes need a record the component cannot rewrite.",
        applies: |c| matches!(ty(c), T::Api | T::Service | T::IdentityProvider | T::ApiGateway),
        done: |a, c| linked_to(a, c, &[T::AuditService]),
    },
    TaskRule {
        id: "CRITICALITY",
        title: "Set the criticality",
        hint: "Criticality tells which components to review first.",
        applies: |_| true,
        done: |_, c| c.fields.criticality.is_some(),
    },
];

/// State of a task.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TaskStatus {
    /// Still to do.
    Open,
    /// The architecture satisfies the rule.
    Done,
    /// Dismissed with a reason.
    Dismissed,
}

impl TaskStatus {
    /// Wire form.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Open => "open",
            Self::Done => "done",
            Self::Dismissed => "dismissed",
        }
    }
}

/// A task for one component.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Task {
    /// Rule.
    pub rule_id: &'static str,
    /// Component.
    pub component_id: Uuid,
    /// Title.
    pub title: &'static str,
    /// Hint.
    pub hint: &'static str,
    /// State.
    pub status: TaskStatus,
    /// Reason, when dismissed.
    pub reason: Option<String>,
}

/// A dismissal: `(rule id, component id, reason)`.
pub type Dismissal = (String, Uuid, String);

/// Tasks of the architecture, by component then rule. A dismissed task stays dismissed even when it would be done.
pub fn tasks(arch: &Architecture, dismissals: &[Dismissal]) -> Vec<Task> {
    let mut out = Vec::new();
    for c in &arch.components {
        for r in RULES.iter().filter(|r| (r.applies)(c)) {
            let dismissed = dismissals
                .iter()
                .find(|(rule, comp, _)| rule == r.id && *comp == c.audit.id);
            let status = if dismissed.is_some() {
                TaskStatus::Dismissed
            } else if (r.done)(arch, c) {
                TaskStatus::Done
            } else {
                TaskStatus::Open
            };
            out.push(Task {
                rule_id: r.id,
                component_id: c.audit.id,
                title: r.title,
                hint: r.hint,
                status,
                reason: dismissed.map(|d| d.2.clone()),
            });
        }
    }
    out
}

/// Cloud and product names a type is known by, for the palette search.
pub fn examples(t: T) -> &'static [&'static str] {
    match t {
        T::RelationalDatabase => &["PostgreSQL", "MySQL", "Amazon RDS", "Azure SQL"],
        T::ObjectStorage => &["Amazon S3", "Azure Blob Storage", "Google Cloud Storage"],
        T::Cache => &["Redis", "Memcached", "ElastiCache"],
        T::SearchIndex => &["Elasticsearch", "OpenSearch"],
        T::MessageBroker => &["Kafka", "RabbitMQ", "Amazon SQS", "Azure Service Bus"],
        T::ApiGateway => &["Amazon API Gateway", "Kong", "Azure API Management"],
        T::ServerlessFunction => &["AWS Lambda", "Azure Functions", "Cloud Functions"],
        T::IdentityProvider => &["Keycloak", "Okta", "Entra ID", "Cognito"],
        T::SecretsManager => &["HashiCorp Vault", "AWS Secrets Manager", "Azure Key Vault"],
        T::KeyManagement => &["AWS KMS", "Cloud KMS", "HSM"],
        T::ContainerPlatform => &["Kubernetes", "Amazon ECS", "Docker"],
        T::CicdPipeline => &["GitHub Actions", "GitLab CI", "Jenkins"],
        T::ThirdPartySaas => &["Stripe", "Salesforce", "SendGrid"],
        T::Backup => &["AWS Backup", "Veeam"],
        T::AuditService => &["CloudTrail", "Splunk", "SIEM"],
        T::FileStore => &["NFS", "SMB share", "Amazon EFS"],
        T::Webhook => &["GitHub webhook", "Stripe webhook"],
        T::LinkedThreatModel => &["Identity platform", "Shared service"],
        T::CloudService => &["Amazon EC2", "Azure VM", "Compute Engine"],
        _ => &[],
    }
}

/// Every component type, in palette order.
pub const COMPONENT_TYPES: &[T] = &[
    T::WebFrontend,
    T::MobileApp,
    T::DesktopClient,
    T::BrowserExtension,
    T::ApiGateway,
    T::Api,
    T::MessageBroker,
    T::Webhook,
    T::ExternalConnector,
    T::Service,
    T::Worker,
    T::Scheduler,
    T::ServerlessFunction,
    T::RelationalDatabase,
    T::ObjectStorage,
    T::Cache,
    T::SearchIndex,
    T::FileStore,
    T::Backup,
    T::IdentityProvider,
    T::AuthorizationService,
    T::SecretsManager,
    T::KeyManagement,
    T::AuditService,
    T::CloudService,
    T::ContainerPlatform,
    T::CicdPipeline,
    T::ThirdPartySaas,
    T::Library,
    T::HumanUser,
    T::ExternalSystem,
    T::LinkedThreatModel,
];

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_palette_lists_every_type_once() {
        let mut keys: Vec<_> = COMPONENT_TYPES.iter().map(|t| t.as_str()).collect();
        keys.sort_unstable();
        keys.dedup();
        assert_eq!(keys.len(), 32);
    }

    #[test]
    fn rule_ids_are_unique() {
        let mut ids: Vec<_> = RULES.iter().map(|r| r.id).collect();
        ids.sort_unstable();
        let n = ids.len();
        ids.dedup();
        assert_eq!(n, ids.len());
    }
}
