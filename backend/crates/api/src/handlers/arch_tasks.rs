//! Architecture tasks and the component type palette (ADR 0055).
//!
//! Tasks are computed on read from versioned rules; only dismissals are stored. Everything is under
//! `/threat-models/{id}`, which the tenant guard checks; the component in the path must belong to it (`404`).

use axum::extract::State;
use axum::http::StatusCode;
use axum::Json;
use serde::{Deserialize, Serialize};
use tm_domain::threat::arch::layer;
use tm_domain::threat::tasks::{self, TaskStatus, COMPONENT_TYPES, RULES, TASK_RULESET_VERSION};
use uuid::Uuid;

use crate::auth::Identity;
use crate::dto::check_len;
use crate::error::{ApiError, ApiResult};
use crate::extract::{ApiJson, ApiPath, ApiQuery};
use crate::AppState;

/// `ArchitectureTask`.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskDto {
    pub rule_id: &'static str,
    pub component_id: Uuid,
    pub title: &'static str,
    pub hint: &'static str,
    pub status: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
}

/// `ArchitectureTasks`.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TasksDto {
    pub ruleset_version: u32,
    pub open: usize,
    pub done: usize,
    pub dismissed: usize,
    pub tasks: Vec<TaskDto>,
}

/// `GET /threat-models/{id}/tasks`
pub async fn list(
    State(state): State<AppState>,
    ApiPath(tm): ApiPath<Uuid>,
) -> ApiResult<Json<TasksDto>> {
    let agg = state.store.load_threat_model(tm).await?;
    let dismissals = state.store.list_task_dismissals(tm).await?;
    let tasks = tasks::tasks(&agg.arch, &dismissals);
    let count = |s: TaskStatus| tasks.iter().filter(|t| t.status == s).count();
    Ok(Json(TasksDto {
        ruleset_version: TASK_RULESET_VERSION,
        open: count(TaskStatus::Open),
        done: count(TaskStatus::Done),
        dismissed: count(TaskStatus::Dismissed),
        tasks: tasks
            .into_iter()
            .map(|t| TaskDto {
                rule_id: t.rule_id,
                component_id: t.component_id,
                title: t.title,
                hint: t.hint,
                status: t.status.as_str(),
                reason: t.reason,
            })
            .collect(),
    }))
}

/// Body of `PUT …/tasks/{rule}/{component}`: `TaskDismissal`.
#[derive(Debug, Deserialize)]
pub struct DismissInput {
    pub reason: String,
}

/// `PUT /threat-models/{id}/tasks/{rule}/{component}`: dismiss with a reason.
pub async fn dismiss(
    State(state): State<AppState>,
    identity: Identity,
    ApiPath((tm, rule, component)): ApiPath<(Uuid, String, Uuid)>,
    ApiJson(input): ApiJson<DismissInput>,
) -> ApiResult<StatusCode> {
    if !RULES.iter().any(|r| r.id == rule) {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "task rule not found"));
    }
    let reason = input.reason.trim();
    check_len("reason", reason, 1, 500)?;
    state
        .store
        .dismiss_task(tm, &rule, component, reason, identity.subject.as_deref())
        .await?;
    Ok(StatusCode::NO_CONTENT)
}

/// `DELETE /threat-models/{id}/tasks/{rule}/{component}`: take the dismissal back.
pub async fn reopen(
    State(state): State<AppState>,
    ApiPath((tm, rule, component)): ApiPath<(Uuid, String, Uuid)>,
) -> ApiResult<StatusCode> {
    state.store.reopen_task(tm, &rule, component).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Query of `GET /component-types`.
#[derive(Debug, Deserialize)]
pub struct TypeQuery {
    #[serde(default)]
    pub q: Option<String>,
}

/// `ComponentTypeInfo`.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TypeDto {
    #[serde(rename = "type")]
    pub component_type: &'static str,
    pub label: String,
    pub layer: &'static str,
    pub examples: Vec<&'static str>,
}

fn label(key: &str) -> String {
    let s = key.replace('-', " ");
    let mut c = s.chars();
    c.next()
        .map(|f| f.to_uppercase().collect::<String>() + c.as_str())
        .unwrap_or_default()
}

/// `GET /component-types?q=`: the palette, searched by type, layer or a product name.
pub async fn types(ApiQuery(q): ApiQuery<TypeQuery>) -> Json<Vec<TypeDto>> {
    let needle =
        q.q.as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_lowercase);
    Json(
        COMPONENT_TYPES
            .iter()
            .map(|t| TypeDto {
                component_type: t.as_str(),
                label: label(t.as_str()),
                layer: layer(*t).as_str(),
                examples: tasks::examples(*t).to_vec(),
            })
            .filter(|d| {
                needle.as_ref().is_none_or(|n| {
                    d.component_type.contains(n.as_str())
                        || d.label.to_lowercase().contains(n.as_str())
                        || d.layer.contains(n.as_str())
                        || d.examples
                            .iter()
                            .any(|e| e.to_lowercase().contains(n.as_str()))
                })
            })
            .collect(),
    )
}
