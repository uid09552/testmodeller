//! Webhooks of a project (ADR 0028): `/projects/{projectId}/webhooks`.
//!
//! The project is in the path, so the tenant guard covers it; a webhook id is an item of that
//! project and storage answers "not found" for one that belongs to another. The signing secret
//! is shown once, when it is created or rotated, and never read back.

use axum::extract::State;
use axum::http::StatusCode;
use axum::Json;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use tm_storage::{Delivery, Webhook, WebhookFields};
use uuid::Uuid;

use crate::auth::Identity;
use crate::dto::check_len;
use crate::egress;
use crate::error::{ApiError, ApiResult};
use crate::extract::{ApiJson, ApiPath};
use crate::webhooks::{self, EVENTS, PING};
use crate::AppState;

/// A webhook as the API shows it: never the secret.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WebhookDto {
    pub id: Uuid,
    pub name: String,
    pub url: String,
    pub events: Vec<String>,
    pub enabled: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub created_by: Option<String>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

impl From<&Webhook> for WebhookDto {
    fn from(w: &Webhook) -> Self {
        Self {
            id: w.id,
            name: w.name.clone(),
            url: w.url.clone(),
            events: w.events.clone(),
            enabled: w.enabled,
            created_by: w.created_by.clone(),
            created_at: w.created_at,
            updated_at: w.updated_at,
        }
    }
}

/// A webhook with its secret, in the answer of create and rotate only.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WebhookWithSecret {
    #[serde(flatten)]
    pub webhook: WebhookDto,
    /// The signing secret; shown once.
    pub secret: String,
}

/// Body of create and replace.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WebhookInput {
    pub name: String,
    pub url: String,
    pub events: Vec<String>,
    #[serde(default = "enabled")]
    pub enabled: bool,
}

fn enabled() -> bool {
    true
}

/// One delivery attempt record.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeliveryDto {
    pub id: Uuid,
    pub event: String,
    pub status: String,
    pub attempts: i32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub http_status: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_error: Option<String>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

impl From<&Delivery> for DeliveryDto {
    fn from(d: &Delivery) -> Self {
        Self {
            id: d.id,
            event: d.event.clone(),
            status: d.status.clone(),
            attempts: d.attempts,
            http_status: d.http_status,
            last_error: d.last_error.clone(),
            created_at: d.created_at,
            updated_at: d.updated_at,
        }
    }
}

/// Validates the client-set fields; the URL is checked against the SSRF guard now and again
/// when each delivery is sent.
async fn fields(state: &AppState, input: WebhookInput) -> ApiResult<WebhookFields> {
    check_len("name", &input.name, 1, 200)?;
    check_len("url", &input.url, 1, 2048)?;
    egress::check(&input.url, state.egress)
        .await
        .map_err(|e| ApiError::unprocessable(format!("url: {e}")))?;
    let mut events: Vec<String> = Vec::new();
    for e in input.events {
        if !EVENTS.contains(&e.as_str()) {
            return Err(ApiError::unprocessable(format!(
                "events: \"{e}\" is not an event; choose from {}",
                EVENTS.join(", ")
            )));
        }
        if !events.contains(&e) {
            events.push(e);
        }
    }
    if events.is_empty() {
        return Err(ApiError::unprocessable("events: choose at least one event"));
    }
    Ok(WebhookFields {
        name: input.name.trim().to_owned(),
        url: input.url.trim().to_owned(),
        events,
        enabled: input.enabled,
    })
}

fn seal(state: &AppState) -> ApiResult<(String, tm_storage::SealedSecret)> {
    let secret = webhooks::generate_secret();
    let sealed = state.secrets.seal(&secret).map_err(|e| {
        tracing::error!(error = %e, "cannot seal a webhook secret");
        ApiError::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            "the secret could not be stored",
        )
    })?;
    Ok((secret, sealed))
}

/// `GET /projects/{projectId}/webhooks`
pub async fn list(
    State(state): State<AppState>,
    ApiPath(project): ApiPath<Uuid>,
) -> ApiResult<Json<Vec<WebhookDto>>> {
    let all = state.store.list_webhooks(project).await?;
    Ok(Json(all.iter().map(Into::into).collect()))
}

/// `POST /projects/{projectId}/webhooks`
pub async fn create(
    State(state): State<AppState>,
    identity: Identity,
    ApiPath(project): ApiPath<Uuid>,
    ApiJson(input): ApiJson<WebhookInput>,
) -> ApiResult<(StatusCode, Json<WebhookWithSecret>)> {
    let fields = fields(&state, input).await?;
    let (secret, sealed) = seal(&state)?;
    let created = state
        .store
        .create_webhook(project, &fields, &sealed, identity.subject.as_deref())
        .await?;
    Ok((
        StatusCode::CREATED,
        Json(WebhookWithSecret {
            webhook: (&created).into(),
            secret,
        }),
    ))
}

/// `GET /projects/{projectId}/webhooks/{webhookId}`
pub async fn get(
    State(state): State<AppState>,
    ApiPath((project, id)): ApiPath<(Uuid, Uuid)>,
) -> ApiResult<Json<WebhookDto>> {
    Ok(Json((&state.store.get_webhook(project, id).await?).into()))
}

/// `PUT /projects/{projectId}/webhooks/{webhookId}`: replaces name, URL, events and `enabled`.
pub async fn replace(
    State(state): State<AppState>,
    ApiPath((project, id)): ApiPath<(Uuid, Uuid)>,
    ApiJson(input): ApiJson<WebhookInput>,
) -> ApiResult<Json<WebhookDto>> {
    let fields = fields(&state, input).await?;
    let updated = state.store.update_webhook(project, id, &fields).await?;
    Ok(Json((&updated).into()))
}

/// `DELETE /projects/{projectId}/webhooks/{webhookId}`
pub async fn delete(
    State(state): State<AppState>,
    ApiPath((project, id)): ApiPath<(Uuid, Uuid)>,
) -> ApiResult<StatusCode> {
    state.store.delete_webhook(project, id).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// `POST /projects/{projectId}/webhooks/{webhookId}/rotate-secret`
pub async fn rotate_secret(
    State(state): State<AppState>,
    ApiPath((project, id)): ApiPath<(Uuid, Uuid)>,
) -> ApiResult<Json<WebhookWithSecret>> {
    let (secret, sealed) = seal(&state)?;
    let updated = state
        .store
        .rotate_webhook_secret(project, id, &sealed)
        .await?;
    Ok(Json(WebhookWithSecret {
        webhook: (&updated).into(),
        secret,
    }))
}

/// `POST /projects/{projectId}/webhooks/{webhookId}/test`: queues a `ping` delivery.
pub async fn test(
    State(state): State<AppState>,
    ApiPath((project, id)): ApiPath<(Uuid, Uuid)>,
) -> ApiResult<(StatusCode, Json<DeliveryDto>)> {
    let payload = webhooks::envelope(PING, project, serde_json::json!({}));
    let queued = state
        .store
        .queue_delivery(project, id, PING, &payload)
        .await?;
    Ok((StatusCode::ACCEPTED, Json((&queued).into())))
}

/// `GET /projects/{projectId}/webhooks/{webhookId}/deliveries`: the latest 50.
pub async fn deliveries(
    State(state): State<AppState>,
    ApiPath((project, id)): ApiPath<(Uuid, Uuid)>,
) -> ApiResult<Json<Vec<DeliveryDto>>> {
    let all = state.store.list_deliveries(project, id, 50).await?;
    Ok(Json(all.iter().map(Into::into).collect()))
}
