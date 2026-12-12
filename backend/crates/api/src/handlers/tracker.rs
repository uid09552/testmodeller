//! Issue tracker of a project (ADR 0048): `/projects/{projectId}/tracker`.
//!
//! The project is in the path, so the tenant guard covers it. The target of a ticket arrives in
//! the body, so it is checked with `require_tenant` and again by storage against the project's
//! threat model. The secret is sealed, never returned and never logged.

use axum::extract::State;
use axum::http::StatusCode;
use axum::Json;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tm_domain::threat::{ControlStatus, Threat};
use tm_storage::{
    NewTicket, TenantScope, TicketTarget, TrackerConnection, TrackerFields, TrackerTicket,
};
use uuid::Uuid;

use crate::auth::Identity;
use crate::dto::check_len;
use crate::egress;
use crate::error::{ApiError, ApiResult};
use crate::extract::{ApiJson, ApiPath};
use crate::tenant_guard::require_tenant;
use crate::tracker::{self, Config};
use crate::AppState;

/// Most tickets one sync round reads.
const SYNC_LIMIT: usize = 500;

/// A connection as the API shows it: never the secret or the token's hash.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackerDto {
    pub provider: String,
    pub base_url: String,
    pub project_key: String,
    pub issue_type: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub username: Option<String>,
    pub done_states: Vec<String>,
    pub enabled: bool,
    /// The secret is stored; its value is never returned.
    pub has_secret: bool,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

impl From<&TrackerConnection> for TrackerDto {
    fn from(c: &TrackerConnection) -> Self {
        Self {
            provider: c.provider.clone(),
            base_url: c.base_url.clone(),
            project_key: c.project_key.clone(),
            issue_type: c.issue_type.clone(),
            username: c.username.clone(),
            done_states: c.done_states.clone(),
            enabled: c.enabled,
            has_secret: true,
            created_at: c.created_at,
            updated_at: c.updated_at,
        }
    }
}

/// The connection with the token an inbound webhook uses, shown once.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackerWithHook {
    #[serde(flatten)]
    pub tracker: TrackerDto,
    /// Path of the inbound webhook relative to the API root, shown once.
    pub hook_path: String,
}

/// Body of `PUT`.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackerInput {
    pub provider: String,
    pub base_url: String,
    pub project_key: String,
    pub issue_type: Option<String>,
    pub username: Option<String>,
    /// API token or personal access token. Required for a new connection; left out, the stored
    /// one is kept.
    pub secret: Option<String>,
    #[serde(default)]
    pub done_states: Vec<String>,
    #[serde(default = "yes")]
    pub enabled: bool,
}

fn yes() -> bool {
    true
}

/// A ticket as the API shows it.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TicketDto {
    pub id: Uuid,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub threat_id: Option<Uuid>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub control_id: Option<Uuid>,
    pub external_id: String,
    pub url: String,
    pub status: String,
    pub done: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_synced_at: Option<DateTime<Utc>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_error: Option<String>,
    pub created_at: DateTime<Utc>,
}

impl From<&TrackerTicket> for TicketDto {
    fn from(t: &TrackerTicket) -> Self {
        Self {
            id: t.id,
            threat_id: t.threat_id,
            control_id: t.control_id,
            external_id: t.external_id.clone(),
            url: t.url.clone(),
            status: t.status.clone(),
            done: t.done,
            last_synced_at: t.last_synced_at,
            last_error: t.last_error.clone(),
            created_at: t.created_at,
        }
    }
}

/// Body of `POST …/tracker/tickets`.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TicketInput {
    /// `threat` or `control`.
    pub kind: String,
    pub target_id: Uuid,
}

/// Answer of the connection test.
#[derive(Debug, Serialize)]
pub struct TestResult {
    pub ok: bool,
    pub message: String,
}

/// Answer of a sync.
#[derive(Debug, Serialize, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SyncResult {
    pub checked: usize,
    pub changed: usize,
    pub failed: usize,
    /// Controls set to `implemented` because their ticket is done.
    pub controls_implemented: usize,
}

fn hash_token(token: &str) -> String {
    Sha256::digest(token.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

fn new_token() -> String {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).expect("the OS random number generator failed");
    let mut s = String::from("tmh_");
    for b in bytes {
        s.push_str(&format!("{b:02x}"));
    }
    s
}

fn hook_path(project: Uuid, token: &str) -> String {
    format!("/tracker-hooks/{project}/{token}")
}

fn config(c: &TrackerConnection) -> Config {
    Config {
        provider: c.provider.clone(),
        base_url: c.base_url.clone(),
        project_key: c.project_key.clone(),
        issue_type: c.issue_type.clone(),
        username: c.username.clone(),
        done_states: c.done_states.clone(),
    }
}

async fn open_secret(state: &AppState, project: Uuid) -> ApiResult<String> {
    let (nonce, ciphertext) = state.store.tracker_secret(project).await?;
    state.secrets.open(&nonce, &ciphertext).map_err(|e| {
        tracing::error!(error = %e, "cannot open a tracker secret");
        ApiError::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            "the stored token could not be read; enter it again",
        )
    })
}

async fn connection(state: &AppState, project: Uuid) -> ApiResult<TrackerConnection> {
    state
        .store
        .get_tracker(project)
        .await?
        .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "tracker connection not found"))
}

/// `GET /projects/{projectId}/tracker`
pub async fn get(
    State(state): State<AppState>,
    ApiPath(project): ApiPath<Uuid>,
) -> ApiResult<Json<TrackerDto>> {
    Ok(Json((&connection(&state, project).await?).into()))
}

/// `PUT /projects/{projectId}/tracker`: creates (201, with the webhook path) or replaces.
pub async fn save(
    State(state): State<AppState>,
    identity: Identity,
    ApiPath(project): ApiPath<Uuid>,
    ApiJson(input): ApiJson<TrackerInput>,
) -> ApiResult<(StatusCode, Json<serde_json::Value>)> {
    if !tracker::PROVIDERS.contains(&input.provider.as_str()) {
        return Err(ApiError::unprocessable(format!(
            "provider: choose one of {}",
            tracker::PROVIDERS.join(", ")
        )));
    }
    check_len("baseUrl", &input.base_url, 1, 2048)?;
    check_len("projectKey", &input.project_key, 1, 200)?;
    egress::check(input.base_url.trim(), state.egress)
        .await
        .map_err(|e| ApiError::unprocessable(format!("baseUrl: {e}")))?;
    let username = input
        .username
        .as_deref()
        .map(str::trim)
        .filter(|u| !u.is_empty())
        .map(str::to_owned);
    if input.provider == "jira-cloud" && username.is_none() {
        return Err(ApiError::unprocessable(
            "username: Jira Cloud needs the e-mail address of the account that owns the API token",
        ));
    }
    let issue_type = input
        .issue_type
        .as_deref()
        .map(str::trim)
        .filter(|t| !t.is_empty())
        .unwrap_or("Task")
        .to_owned();
    check_len("issueType", &issue_type, 1, 100)?;
    let mut done_states: Vec<String> = Vec::new();
    for s in input.done_states {
        let s = s.trim().to_owned();
        check_len("doneStates", &s, 1, 100)?;
        if !done_states.contains(&s) {
            done_states.push(s);
        }
    }
    if done_states.len() > 20 {
        return Err(ApiError::unprocessable("doneStates: at most 20"));
    }
    let fields = TrackerFields {
        provider: input.provider,
        base_url: input.base_url.trim().trim_end_matches('/').to_owned(),
        project_key: input.project_key.trim().to_owned(),
        issue_type,
        username,
        done_states,
        enabled: input.enabled,
    };
    let existing = state.store.get_tracker(project).await?;
    let secret = match input
        .secret
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        Some(s) => {
            check_len("secret", s, 1, 4096)?;
            let sealed = state.secrets.seal(s).map_err(|e| {
                tracing::error!(error = %e, "cannot seal a tracker secret");
                ApiError::new(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "the token could not be stored",
                )
            })?;
            Some(sealed)
        }
        None if existing.is_some() => None,
        None => return Err(ApiError::unprocessable("secret: enter the token")),
    };
    let token = existing.is_none().then(new_token);
    let saved = state
        .store
        .save_tracker(
            project,
            &fields,
            secret.as_ref(),
            token.as_deref().map(hash_token).as_deref(),
            identity.subject.as_deref(),
        )
        .await?;
    let dto = TrackerDto::from(&saved);
    match token {
        Some(t) => Ok((
            StatusCode::CREATED,
            Json(
                serde_json::to_value(TrackerWithHook {
                    tracker: dto,
                    hook_path: hook_path(project, &t),
                })
                .unwrap_or_default(),
            ),
        )),
        None => Ok((
            StatusCode::OK,
            Json(serde_json::to_value(dto).unwrap_or_default()),
        )),
    }
}

/// `DELETE /projects/{projectId}/tracker`
pub async fn delete(
    State(state): State<AppState>,
    ApiPath(project): ApiPath<Uuid>,
) -> ApiResult<StatusCode> {
    state.store.delete_tracker(project).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// `POST /projects/{projectId}/tracker/test`: reads the project in the tracker.
pub async fn test(
    State(state): State<AppState>,
    ApiPath(project): ApiPath<Uuid>,
) -> ApiResult<Json<TestResult>> {
    let conn = connection(&state, project).await?;
    let secret = open_secret(&state, project).await?;
    let result = tracker::send(tracker::test_call(&config(&conn), &secret), state.egress).await;
    Ok(Json(match result {
        Ok(_) => TestResult {
            ok: true,
            message: "Connected: the project was found and the token is accepted.".into(),
        },
        Err(message) => TestResult { ok: false, message },
    }))
}

/// `POST /projects/{projectId}/tracker/rotate-hook`: a new inbound webhook token, shown once.
pub async fn rotate_hook(
    State(state): State<AppState>,
    ApiPath(project): ApiPath<Uuid>,
) -> ApiResult<Json<serde_json::Value>> {
    let token = new_token();
    let saved = state
        .store
        .rotate_tracker_hook(project, &hash_token(&token))
        .await?;
    Ok(Json(
        serde_json::to_value(TrackerWithHook {
            tracker: (&saved).into(),
            hook_path: hook_path(project, &token),
        })
        .unwrap_or_default(),
    ))
}

/// `GET /projects/{projectId}/tracker/tickets`
pub async fn list_tickets(
    State(state): State<AppState>,
    ApiPath(project): ApiPath<Uuid>,
) -> ApiResult<Json<Vec<TicketDto>>> {
    let all = state.store.list_tickets(project).await?;
    Ok(Json(all.iter().map(Into::into).collect()))
}

fn threat_text(t: &Threat) -> (String, String) {
    let f = &t.fields;
    let mut parts = vec![format!(
        "Threat {} ({}) found in TestModeller.",
        t.display_id(),
        f.category
    )];
    for (label, text) in [
        ("Scenario", &f.scenario),
        ("Attacker objective", &f.attacker_objective),
        ("Consequences", &f.consequences),
    ] {
        if let Some(text) = text.as_deref().filter(|s| !s.trim().is_empty()) {
            parts.push(format!("{label}: {text}"));
        }
    }
    (
        format!("{}: {}", t.display_id(), f.title),
        parts.join("\n\n"),
    )
}

/// `POST /projects/{projectId}/tracker/tickets`: creates a ticket for a threat or a control.
pub async fn create_ticket(
    State(state): State<AppState>,
    identity: Identity,
    ApiPath(project): ApiPath<Uuid>,
    ApiJson(input): ApiJson<TicketInput>,
) -> ApiResult<(StatusCode, Json<TicketDto>)> {
    let target = match input.kind.as_str() {
        "threat" => TicketTarget::Threat(input.target_id),
        "control" => TicketTarget::Control(input.target_id),
        _ => return Err(ApiError::unprocessable("kind: choose threat or control")),
    };
    // The id is not in the path: check its tenant here and its project in storage.
    let scope = match target {
        TicketTarget::Threat(_) => TenantScope::Threat,
        TicketTarget::Control(_) => TenantScope::Control,
    };
    require_tenant(&state, &identity, scope, input.target_id).await?;
    let conn = connection(&state, project).await?;
    if !conn.enabled {
        return Err(ApiError::unprocessable(
            "the tracker connection is switched off",
        ));
    }
    let tm = state.store.threat_model_of_project(project).await?;
    let model = state.store.load_threat_model(tm.audit.id).await?;
    let (title, description) = match target {
        TicketTarget::Threat(id) => {
            let t = model
                .threats
                .iter()
                .find(|t| t.audit.id == id)
                .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "threat not found"))?;
            threat_text(t)
        }
        TicketTarget::Control(id) => {
            let c = model
                .controls
                .iter()
                .find(|c| c.audit.id == id)
                .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "control not found"))?;
            let f = &c.fields;
            let mut parts = vec![format!(
                "Security control {} ({}, {}) planned in TestModeller.",
                c.display_id(),
                f.control_type,
                f.category
            )];
            for (label, text) in [
                ("Description", &f.description),
                ("Acceptance criteria", &f.acceptance_criteria),
            ] {
                if let Some(text) = text.as_deref().filter(|s| !s.trim().is_empty()) {
                    parts.push(format!("{label}: {text}"));
                }
            }
            (
                format!("{}: {}", c.display_id(), f.name),
                parts.join("\n\n"),
            )
        }
    };
    let cfg = config(&conn);
    let secret = open_secret(&state, project).await?;
    let body = tracker::send(
        tracker::create_call(&cfg, &secret, &title, &description),
        state.egress,
    )
    .await
    .map_err(|m| ApiError::new(StatusCode::BAD_GATEWAY, m))?;
    let mut remote = tracker::parse_remote(&cfg, &body)
        .map_err(|m| ApiError::new(StatusCode::BAD_GATEWAY, m))?;
    // Jira answers a create with the key only; read the status once (best effort).
    if let Ok(b) = tracker::send(
        tracker::status_call(&cfg, &secret, &remote.external_id),
        state.egress,
    )
    .await
    {
        if let Ok(r) = tracker::parse_remote(&cfg, &b) {
            remote.status = r.status;
            remote.done = r.done;
        }
    }
    let created = state
        .store
        .create_ticket(
            project,
            &NewTicket {
                target,
                external_id: &remote.external_id,
                url: &remote.url,
                status: &remote.status,
                done: remote.done,
                created_by: identity.subject.as_deref(),
            },
        )
        .await?;
    Ok((StatusCode::CREATED, Json((&created).into())))
}

/// `DELETE /projects/{projectId}/tracker/tickets/{ticketId}`: unlinks; the work item stays.
pub async fn delete_ticket(
    State(state): State<AppState>,
    ApiPath((project, id)): ApiPath<(Uuid, Uuid)>,
) -> ApiResult<StatusCode> {
    state.store.delete_ticket(project, id).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Reads one ticket again and records it; a done ticket of a planned control sets the control to
/// `implemented` (never `verified`: that needs evidence). Returns whether anything changed and
/// whether a control was set.
async fn sync_one(
    state: &AppState,
    cfg: &Config,
    secret: &str,
    ticket: &TrackerTicket,
) -> Result<(bool, bool), String> {
    let body = match tracker::send(
        tracker::status_call(cfg, secret, &ticket.external_id),
        state.egress,
    )
    .await
    {
        Ok(b) => b,
        Err(m) => {
            let _ = state
                .store
                .record_ticket_sync(ticket.id, None, Some(&m))
                .await;
            return Err(m);
        }
    };
    let remote = tracker::parse_remote(cfg, &body)?;
    let changed = remote.status != ticket.status || remote.done != ticket.done;
    state
        .store
        .record_ticket_sync(ticket.id, Some((&remote.status, remote.done)), None)
        .await
        .map_err(|e| e.to_string())?;
    let mut implemented = false;
    if let (true, Some(control)) = (remote.done, ticket.control_id) {
        implemented = implement_control(state, ticket.project_id, control).await;
    }
    Ok((changed, implemented))
}

/// Sets a planned control to implemented; any other status, or a missing control, is left alone.
async fn implement_control(state: &AppState, project: Uuid, control: Uuid) -> bool {
    let Ok(tm) = state.store.threat_model_of_project(project).await else {
        return false;
    };
    let Ok(model) = state.store.load_threat_model(tm.audit.id).await else {
        return false;
    };
    let Some(c) = model.controls.iter().find(|c| c.audit.id == control) else {
        return false;
    };
    if c.fields.status != ControlStatus::Planned {
        return false;
    }
    let mut fields = c.fields.clone();
    fields.status = ControlStatus::Implemented;
    let done = state
        .store
        .update_tm_control(tm.audit.id, control, c.audit.version, &fields)
        .await
        .is_ok();
    if done {
        // The tracker is the actor: no user is behind a webhook or the background sync (ADR 0077).
        if let Ok(tenant) = state
            .store
            .tenant_of(tm_storage::TenantScope::Project, project)
            .await
        {
            let row = tm_storage::NewAuditRow {
                tenant: &tenant,
                actor: Some("tracker"),
                area: "threat-model",
                action: "implement",
                entity: "controls",
                entity_id: Some(control),
            };
            if let Err(e) = state.store.record_audit(&row).await {
                tracing::warn!(error = %e, "could not write the audit log");
            }
        }
    }
    done
}

/// Reads every ticket of a project again.
pub async fn sync_project(state: &AppState, project: Uuid) -> ApiResult<SyncResult> {
    let conn = connection(state, project).await?;
    let secret = open_secret(state, project).await?;
    let cfg = config(&conn);
    let tickets = state.store.list_tickets(project).await?;
    let mut result = SyncResult::default();
    for ticket in tickets.iter().take(SYNC_LIMIT) {
        result.checked += 1;
        match sync_one(state, &cfg, &secret, ticket).await {
            Ok((changed, implemented)) => {
                result.changed += usize::from(changed);
                result.controls_implemented += usize::from(implemented);
            }
            Err(_) => result.failed += 1,
        }
    }
    Ok(result)
}

/// `POST /projects/{projectId}/tracker/sync`
pub async fn sync(
    State(state): State<AppState>,
    ApiPath(project): ApiPath<Uuid>,
) -> ApiResult<Json<SyncResult>> {
    Ok(Json(sync_project(&state, project).await?))
}

/// `POST /tracker-hooks/{projectId}/{token}`: the tracker's webhook. Open (no JWT): the token in
/// the path is the credential, kept as a hash. The payload only names a ticket; the ticket is
/// read again from the tracker, so a forged payload cannot set a status.
pub async fn hook(
    State(state): State<AppState>,
    ApiPath((project, token)): ApiPath<(Uuid, String)>,
    body: axum::body::Bytes,
) -> ApiResult<StatusCode> {
    let not_found = || ApiError::new(StatusCode::NOT_FOUND, "not found");
    let conn = state
        .store
        .get_tracker(project)
        .await
        .map_err(|_| not_found())?
        .ok_or_else(not_found)?;
    if !conn.enabled || hash_token(&token) != conn.hook_hash {
        return Err(not_found());
    }
    let payload: serde_json::Value = serde_json::from_slice(&body).unwrap_or_default();
    let Some(external) = tracker::hook_external_id(&payload) else {
        return Ok(StatusCode::NO_CONTENT);
    };
    let tickets = state.store.list_tickets(project).await?;
    if let Some(ticket) = tickets.iter().find(|t| t.external_id == external) {
        let secret = open_secret(&state, project).await?;
        let _ = sync_one(&state, &config(&conn), &secret, ticket).await;
    }
    Ok(StatusCode::NO_CONTENT)
}

/// Background sync of every enabled connection, every ten minutes. A project whose tracker fails
/// is skipped this round; the error is on its tickets.
pub fn spawn_worker(state: AppState) {
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(std::time::Duration::from_secs(600));
        tick.tick().await;
        loop {
            tick.tick().await;
            let Ok(all) = state.store.enabled_trackers().await else {
                continue;
            };
            for conn in all {
                let _ = sync_project(&state, conn.project_id).await;
            }
        }
    });
}
