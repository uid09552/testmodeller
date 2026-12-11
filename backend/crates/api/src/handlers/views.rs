//! Saved views of a project's lists (ADR 0075): `/projects/{projectId}/views`.
//!
//! The project is in the path, so the tenant guard covers it; a view id is an item of that project and
//! storage answers "not found" for one that belongs to another. A view is shared with everyone of the tenant
//! who can open the project; applying it is done in the browser and changes no data.

use axum::extract::State;
use axum::http::StatusCode;
use axum::Json;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use tm_storage::SavedView;
use uuid::Uuid;

use crate::auth::Identity;
use crate::dto::check_len;
use crate::error::{ApiError, ApiResult};
use crate::extract::{ApiJson, ApiPath, ApiQuery};
use crate::AppState;

/// Longest serialised state of a view.
const MAX_STATE_BYTES: usize = 16 * 1024;

/// A saved view.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ViewDto {
    pub id: Uuid,
    pub area: String,
    pub name: String,
    pub state: serde_json::Value,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub created_by: Option<String>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

impl From<&SavedView> for ViewDto {
    fn from(v: &SavedView) -> Self {
        Self {
            id: v.id,
            area: v.area.clone(),
            name: v.name.clone(),
            state: v.state.clone(),
            created_by: v.created_by.clone(),
            created_at: v.created_at,
            updated_at: v.updated_at,
        }
    }
}

/// Body of create.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ViewInput {
    pub area: String,
    pub name: String,
    pub state: serde_json::Value,
}

/// Body of replace: a new name and optionally a new state.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ViewPatch {
    pub name: String,
    #[serde(default)]
    pub state: Option<serde_json::Value>,
}

/// Query of the list.
#[derive(Debug, Deserialize)]
pub struct ViewQuery {
    area: Option<String>,
}

fn check_area(area: &str) -> ApiResult<()> {
    check_len("area", area, 1, 40)?;
    if !area.chars().all(|c| c.is_ascii_lowercase() || c == '-') {
        return Err(ApiError::unprocessable(
            "area: lowercase letters and hyphens only, for example \"threats\"",
        ));
    }
    Ok(())
}

fn check_state(state: &serde_json::Value) -> ApiResult<()> {
    if !state.is_object() {
        return Err(ApiError::unprocessable("state: must be an object"));
    }
    if state.to_string().len() > MAX_STATE_BYTES {
        return Err(ApiError::unprocessable("state: larger than 16 KB"));
    }
    Ok(())
}

/// `GET /projects/{projectId}/views?area=`
pub async fn list(
    State(state): State<AppState>,
    ApiPath(project): ApiPath<Uuid>,
    ApiQuery(q): ApiQuery<ViewQuery>,
) -> ApiResult<Json<Vec<ViewDto>>> {
    if let Some(a) = &q.area {
        check_area(a)?;
    }
    let all = state.store.list_views(project, q.area.as_deref()).await?;
    Ok(Json(all.iter().map(Into::into).collect()))
}

/// `POST /projects/{projectId}/views`
pub async fn create(
    State(state): State<AppState>,
    identity: Identity,
    ApiPath(project): ApiPath<Uuid>,
    ApiJson(input): ApiJson<ViewInput>,
) -> ApiResult<(StatusCode, Json<ViewDto>)> {
    check_area(&input.area)?;
    check_len("name", input.name.trim(), 1, 60)?;
    check_state(&input.state)?;
    let v = state
        .store
        .create_view(
            project,
            &input.area,
            input.name.trim(),
            &input.state,
            identity.subject.as_deref(),
        )
        .await?;
    Ok((StatusCode::CREATED, Json((&v).into())))
}

/// `PUT /projects/{projectId}/views/{viewId}`: renames, and replaces the state when it is sent.
pub async fn replace(
    State(state): State<AppState>,
    ApiPath((project, id)): ApiPath<(Uuid, Uuid)>,
    ApiJson(input): ApiJson<ViewPatch>,
) -> ApiResult<Json<ViewDto>> {
    check_len("name", input.name.trim(), 1, 60)?;
    if let Some(s) = &input.state {
        check_state(s)?;
    }
    let v = state
        .store
        .update_view(project, id, input.name.trim(), input.state.as_ref())
        .await?;
    Ok(Json((&v).into()))
}

/// `DELETE /projects/{projectId}/views/{viewId}`
pub async fn delete(
    State(state): State<AppState>,
    ApiPath((project, id)): ApiPath<(Uuid, Uuid)>,
) -> ApiResult<StatusCode> {
    state.store.delete_view(project, id).await?;
    Ok(StatusCode::NO_CONTENT)
}
