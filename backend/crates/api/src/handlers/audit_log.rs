//! The audit log of all areas (ADR 0077): `GET /audit` and `GET /audit/export` (CSV).
//!
//! There is no admin role yet (only `User` and `Editor`), so reading needs `Editor`. The log never holds content.
//! It is scoped to the caller's tenant by the query itself.

use axum::extract::State;
use axum::http::header;
use axum::response::{IntoResponse, Response};
use axum::Json;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use tm_storage::{AuditFilter, AuditRow};
use uuid::Uuid;

use crate::auth::{Identity, Role};
use crate::error::{ApiError, ApiResult};
use crate::extract::ApiQuery;
use crate::AppState;

const DEFAULT_LIMIT: i64 = 200;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuditQuery {
    pub actor: Option<String>,
    pub area: Option<String>,
    pub from: Option<DateTime<Utc>>,
    pub to: Option<DateTime<Utc>>,
    pub limit: Option<i64>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AuditEntryDto {
    pub id: i64,
    pub actor: Option<String>,
    pub area: String,
    pub action: String,
    pub entity: String,
    pub entity_id: Option<Uuid>,
    pub at: DateTime<Utc>,
}

impl From<AuditRow> for AuditEntryDto {
    fn from(r: AuditRow) -> Self {
        Self {
            id: r.id,
            actor: r.actor,
            area: r.area,
            action: r.action,
            entity: r.entity,
            entity_id: r.entity_id,
            at: r.at,
        }
    }
}

fn require_reader(identity: &Identity) -> ApiResult<()> {
    if identity.role != Role::Editor {
        return Err(ApiError::new(
            axum::http::StatusCode::FORBIDDEN,
            "the audit log needs the Editor role",
        ));
    }
    Ok(())
}

async fn load(state: &AppState, identity: &Identity, q: AuditQuery) -> ApiResult<Vec<AuditRow>> {
    require_reader(identity)?;
    let limit = q.limit.unwrap_or(DEFAULT_LIMIT);
    if !(1..=tm_storage::MAX_AUDIT_ROWS).contains(&limit) {
        return Err(ApiError::bad_request(format!(
            "limit must be between 1 and {}",
            tm_storage::MAX_AUDIT_ROWS
        )));
    }
    let filter = AuditFilter {
        actor: q.actor.filter(|s| !s.is_empty()),
        area: q.area.filter(|s| !s.is_empty()),
        from: q.from,
        to: q.to,
    };
    Ok(state
        .store
        .list_audit(&identity.tenant, &filter, limit)
        .await?)
}

/// `GET /audit?actor=&area=&from=&to=&limit=`: newest first.
pub async fn list(
    State(state): State<AppState>,
    identity: Identity,
    ApiQuery(q): ApiQuery<AuditQuery>,
) -> ApiResult<Json<Vec<AuditEntryDto>>> {
    let rows = load(&state, &identity, q).await?;
    Ok(Json(rows.into_iter().map(Into::into).collect()))
}

/// A cell that cannot start a formula in a spreadsheet and is quoted when needed.
fn cell(s: &str) -> String {
    let s = if s.starts_with(['=', '+', '-', '@']) {
        format!("'{s}")
    } else {
        s.to_owned()
    };
    if s.contains([',', '"', '\n', '\r']) {
        format!("\"{}\"", s.replace('"', "\"\""))
    } else {
        s
    }
}

/// `GET /audit/export`: the same filters, as CSV.
pub async fn export(
    State(state): State<AppState>,
    identity: Identity,
    ApiQuery(q): ApiQuery<AuditQuery>,
) -> ApiResult<Response> {
    let rows = load(&state, &identity, q).await?;
    let mut out = String::from("at,actor,area,action,entity,entityId\n");
    for r in rows {
        out.push_str(&format!(
            "{},{},{},{},{},{}\n",
            r.at.to_rfc3339(),
            cell(r.actor.as_deref().unwrap_or("")),
            cell(&r.area),
            cell(&r.action),
            cell(&r.entity),
            r.entity_id.map(|i| i.to_string()).unwrap_or_default(),
        ));
    }
    Ok((
        [
            (header::CONTENT_TYPE, "text/csv; charset=utf-8"),
            (
                header::CONTENT_DISPOSITION,
                "attachment; filename=\"audit-log.csv\"",
            ),
        ],
        out,
    )
        .into_response())
}
