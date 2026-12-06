//! Comments on threats, controls, components and flows (ADR 0063), with resolve and an assignee. Everything is under
//! `/threat-models/{id}`, which the tenant guard checks; the target must belong to that threat model (`404`). Only
//! the author edits the text or deletes a comment; anyone who may write can resolve it or assign it.

use axum::extract::State;
use axum::http::StatusCode;
use axum::Json;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Deserializer, Serialize};
use tm_storage::{Comment, CommentPatch, CommentTarget};
use uuid::Uuid;

use crate::auth::Identity;
use crate::dto::check_len;
use crate::error::{ApiError, ApiResult};
use crate::extract::{ApiJson, ApiPath, ApiQuery};
use crate::AppState;

/// `Comment`.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommentDto {
    pub id: Uuid,
    pub target_kind: &'static str,
    pub target_id: Uuid,
    pub body: String,
    pub author: Option<String>,
    pub assignee: Option<String>,
    pub resolved: bool,
    pub resolved_at: Option<DateTime<Utc>>,
    pub resolved_by: Option<String>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

impl From<Comment> for CommentDto {
    fn from(c: Comment) -> Self {
        Self {
            id: c.id,
            target_kind: c.kind.as_str(),
            target_id: c.target_id,
            body: c.body,
            author: c.author,
            assignee: c.assignee,
            resolved: c.resolved_at.is_some(),
            resolved_at: c.resolved_at,
            resolved_by: c.resolved_by,
            created_at: c.created_at,
            updated_at: c.updated_at,
        }
    }
}

fn kind(s: &str) -> ApiResult<CommentTarget> {
    CommentTarget::parse(s).ok_or_else(|| {
        ApiError::new(
            StatusCode::BAD_REQUEST,
            "targetKind is threat, control, component or flow",
        )
    })
}

fn clean(field: &str, v: Option<String>, max: usize) -> ApiResult<Option<String>> {
    let v = v.map(|s| s.trim().to_owned()).filter(|s| !s.is_empty());
    if let Some(s) = &v {
        check_len(field, s, 1, max)?;
    }
    Ok(v)
}

/// `CommentQuery`.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListQuery {
    #[serde(default)]
    pub target_kind: Option<String>,
    #[serde(default)]
    pub target_id: Option<Uuid>,
    #[serde(default)]
    pub resolved: Option<bool>,
}

/// `GET /threat-models/{id}/comments?targetKind=&targetId=&resolved=`
pub async fn list(
    State(state): State<AppState>,
    ApiPath(tm): ApiPath<Uuid>,
    ApiQuery(q): ApiQuery<ListQuery>,
) -> ApiResult<Json<Vec<CommentDto>>> {
    let target = match (q.target_kind.as_deref(), q.target_id) {
        (Some(k), Some(id)) => Some((kind(k)?, id)),
        (None, None) => None,
        _ => {
            return Err(ApiError::new(
                StatusCode::BAD_REQUEST,
                "targetKind and targetId go together",
            ))
        }
    };
    let list = state.store.list_comments(tm, target, q.resolved).await?;
    Ok(Json(list.into_iter().map(Into::into).collect()))
}

/// `CommentInput`.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommentInput {
    pub target_kind: String,
    pub target_id: Uuid,
    pub body: String,
    #[serde(default)]
    pub assignee: Option<String>,
}

/// `POST /threat-models/{id}/comments`
pub async fn create(
    State(state): State<AppState>,
    identity: Identity,
    ApiPath(tm): ApiPath<Uuid>,
    ApiJson(input): ApiJson<CommentInput>,
) -> ApiResult<(StatusCode, Json<CommentDto>)> {
    let k = kind(&input.target_kind)?;
    let body = clean("body", Some(input.body), 4000)?
        .ok_or_else(|| ApiError::new(StatusCode::BAD_REQUEST, "body must not be empty"))?;
    let assignee = clean("assignee", input.assignee, 200)?;
    let c = state
        .store
        .create_comment(
            tm,
            k,
            input.target_id,
            &body,
            identity.subject.as_deref(),
            assignee.as_deref(),
        )
        .await?;
    Ok((StatusCode::CREATED, Json(c.into())))
}

fn present<'de, D, T>(d: D) -> Result<Option<Option<T>>, D::Error>
where
    D: Deserializer<'de>,
    T: Deserialize<'de>,
{
    Option::<T>::deserialize(d).map(Some)
}

/// `CommentPatch`.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PatchInput {
    #[serde(default)]
    pub body: Option<String>,
    /// Absent leaves it; `null` clears it.
    #[serde(default, deserialize_with = "present")]
    pub assignee: Option<Option<String>>,
    #[serde(default)]
    pub resolved: Option<bool>,
}

fn require_author(identity: &Identity, c: &Comment) -> ApiResult<()> {
    match (&c.author, &identity.subject) {
        (Some(a), Some(me)) if a != me => Err(ApiError::new(
            StatusCode::FORBIDDEN,
            "only the author can change the text or delete a comment",
        )),
        _ => Ok(()),
    }
}

/// `PATCH /threat-models/{id}/comments/{commentId}`
pub async fn update(
    State(state): State<AppState>,
    identity: Identity,
    ApiPath((tm, id)): ApiPath<(Uuid, Uuid)>,
    ApiJson(input): ApiJson<PatchInput>,
) -> ApiResult<Json<CommentDto>> {
    let current = state.store.get_comment(tm, id).await?;
    let body =
        match input.body {
            Some(b) => {
                require_author(&identity, &current)?;
                Some(clean("body", Some(b), 4000)?.ok_or_else(|| {
                    ApiError::new(StatusCode::BAD_REQUEST, "body must not be empty")
                })?)
            }
            None => None,
        };
    let assignee = match input.assignee {
        Some(a) => Some(clean("assignee", a, 200)?),
        None => None,
    };
    let c = state
        .store
        .update_comment(
            tm,
            id,
            &CommentPatch {
                body,
                assignee,
                resolved: input.resolved,
            },
            identity.subject.as_deref(),
        )
        .await?;
    Ok(Json(c.into()))
}

/// `DELETE /threat-models/{id}/comments/{commentId}`
pub async fn delete(
    State(state): State<AppState>,
    identity: Identity,
    ApiPath((tm, id)): ApiPath<(Uuid, Uuid)>,
) -> ApiResult<StatusCode> {
    let current = state.store.get_comment(tm, id).await?;
    require_author(&identity, &current)?;
    state.store.delete_comment(tm, id).await?;
    Ok(StatusCode::NO_CONTENT)
}
