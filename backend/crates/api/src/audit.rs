//! The audit log of all areas (ADR 0077): every successful change through the API is recorded with who, what kind
//! of change, which kind of entity and its id, and when. Never the body, so no plan, model or secret content gets in.

use axum::extract::{Request, State};
use axum::http::Method;
use axum::middleware::Next;
use axum::response::Response;
use tm_storage::NewAuditRow;
use uuid::Uuid;

use crate::auth::Identity;
use crate::AppState;

/// What a request changed, taken from the method and the path only.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Change {
    pub area: &'static str,
    pub action: String,
    pub entity: String,
    pub entity_id: Option<Uuid>,
}

/// The area of a path (relative to `/api/v1`), by its first segment.
fn area_of(segments: &[&str]) -> &'static str {
    match segments {
        ["projects", _, "dr", ..] | ["dr", ..] => "disaster-recovery",
        ["threat-models", ..] | ["requirement-catalogs", ..] | ["use-cases", ..] => "threat-model",
        ["models", ..] | ["states", ..] | ["transitions", ..] | ["patterns", ..] => "models",
        ["test-cases", ..] | ["trash", ..] => "test-cases",
        ["projects", _, "test-results", ..] | ["projects", _, "views", ..] => "test-cases",
        ["projects", ..] | ["components", ..] | ["features", ..] | ["templates", ..] => "projects",
        ["settings", ..] | ["me", ..] | ["tracker-hooks", ..] => "settings",
        ["ai", ..] => "ai",
        _ => "other",
    }
}

/// Classifies a request; `None` for reads and for paths with nothing to record.
pub fn classify(method: &Method, path: &str) -> Option<Change> {
    let base = match *method {
        Method::POST => "create",
        Method::PUT | Method::PATCH => "update",
        Method::DELETE => "delete",
        _ => return None,
    };
    let relative = path.strip_prefix("/api/v1").unwrap_or(path);
    let segments: Vec<&str> = relative.split('/').filter(|s| !s.is_empty()).collect();
    if segments.is_empty() {
        return None;
    }
    // Marking one's own notifications read is not a change to the plan or the model.
    if segments.starts_with(&["me", "notifications"]) {
        return None;
    }
    let last_id = segments.iter().rposition(|s| Uuid::parse_str(s).is_ok());
    let entity_id = last_id.and_then(|i| Uuid::parse_str(segments[i]).ok());
    let (entity, action) = match last_id {
        // `/models/{id}/generate`: a verb on one thing.
        Some(i) if i + 2 == segments.len() && i > 0 && *method == Method::POST => {
            (segments[i - 1].to_owned(), segments[i + 1].to_owned())
        }
        // `/features/{id}` or `/projects/{id}/views/{item}`: the thing before the id.
        Some(i) if i + 1 == segments.len() && i > 0 => {
            (segments[i - 1].to_owned(), base.to_owned())
        }
        // `/projects/{id}/views`: the collection after the id.
        _ => (
            segments
                .iter()
                .rev()
                .find(|s| Uuid::parse_str(s).is_err())
                .copied()
                .unwrap_or("other")
                .to_owned(),
            base.to_owned(),
        ),
    };
    Some(Change {
        area: area_of(&segments),
        action,
        entity,
        entity_id,
    })
}

/// Records a successful change after the handler ran. A failure to record is logged and never fails the request.
pub async fn record(State(state): State<AppState>, request: Request, next: Next) -> Response {
    let change = classify(request.method(), request.uri().path());
    let identity = request.extensions().get::<Identity>().cloned();
    let response = next.run(request).await;
    if let (Some(change), Some(identity)) = (change, identity) {
        if response.status().is_success() {
            let row = NewAuditRow {
                tenant: &identity.tenant,
                actor: identity.subject.as_deref(),
                area: change.area,
                action: &change.action,
                entity: &change.entity,
                entity_id: change.entity_id,
            };
            if let Err(e) = state.store.record_audit(&row).await {
                tracing::warn!(error = %e, "could not write the audit log");
            }
        }
    }
    response
}

#[cfg(test)]
mod tests {
    use super::*;

    const ID: &str = "11111111-1111-1111-1111-111111111111";

    fn c(m: Method, p: &str) -> Option<Change> {
        classify(&m, p)
    }

    #[test]
    fn reads_are_not_recorded() {
        assert_eq!(c(Method::GET, &format!("/api/v1/projects/{ID}")), None);
    }

    #[test]
    fn an_item_change_names_the_collection_and_the_id() {
        let ch = c(Method::PUT, &format!("/api/v1/test-cases/{ID}")).unwrap();
        assert_eq!(
            (ch.area, ch.action.as_str(), ch.entity.as_str()),
            ("test-cases", "update", "test-cases")
        );
        assert_eq!(ch.entity_id, Uuid::parse_str(ID).ok());
        let ch = c(Method::DELETE, &format!("/api/v1/features/{ID}")).unwrap();
        assert_eq!((ch.area, ch.action.as_str()), ("projects", "delete"));
    }

    #[test]
    fn a_verb_on_one_thing_is_the_action() {
        let ch = c(Method::POST, &format!("/api/v1/models/{ID}/generate")).unwrap();
        assert_eq!(
            (ch.area, ch.action.as_str(), ch.entity.as_str()),
            ("models", "generate", "models")
        );
    }

    #[test]
    fn a_create_under_a_parent_names_the_collection() {
        let ch = c(Method::POST, &format!("/api/v1/projects/{ID}/dr/elements")).unwrap();
        assert_eq!(
            (ch.area, ch.action.as_str(), ch.entity.as_str()),
            ("disaster-recovery", "create", "elements")
        );
        let ch = c(Method::POST, "/api/v1/projects").unwrap();
        assert_eq!((ch.entity.as_str(), ch.entity_id), ("projects", None));
    }
}
