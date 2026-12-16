//! CI connection of a project (ADR 0079): `/projects/{projectId}/ci`.
//!
//! The project is in the path, so the tenant guard covers it. The token is sealed, never returned and never logged.
//! Every call to the CI server goes through the egress guard (public `https` hosts only, no private address, each
//! redirect checked again), and the token goes only to the server the connection names.

use axum::extract::State;
use axum::http::StatusCode;
use axum::Json;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use tm_storage::{CiConnection, CiFields};
use uuid::Uuid;

use crate::auth::Identity;
use crate::ci;
use crate::dto::check_len;
use crate::egress;
use crate::error::{ApiError, ApiResult};
use crate::extract::{ApiJson, ApiPath};
use crate::handlers::test_results::import_bytes;
use crate::results_import::ResultFormat;
use crate::AppState;

/// A connection as the API shows it: never the token.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CiDto {
    pub provider: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub base_url: Option<String>,
    pub repository: String,
    pub artifact_name: String,
    pub format: String,
    pub enabled: bool,
    /// The token is stored; its value is never returned.
    pub has_secret: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_artifact: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_synced_at: Option<DateTime<Utc>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_status: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_error: Option<String>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

impl From<&CiConnection> for CiDto {
    fn from(c: &CiConnection) -> Self {
        Self {
            provider: c.provider.clone(),
            base_url: c.base_url.clone(),
            repository: c.repository.clone(),
            artifact_name: c.artifact_name.clone(),
            format: c.format.clone(),
            enabled: c.enabled,
            has_secret: true,
            last_artifact: c.last_artifact.clone(),
            last_synced_at: c.last_synced_at,
            last_status: c.last_status.clone(),
            last_error: c.last_error.clone(),
            created_at: c.created_at,
            updated_at: c.updated_at,
        }
    }
}

/// Body of `PUT /projects/{projectId}/ci`.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CiInput {
    pub provider: String,
    pub base_url: Option<String>,
    pub repository: String,
    pub artifact_name: String,
    pub format: ResultFormat,
    #[serde(default = "yes")]
    pub enabled: bool,
    /// Access token; leave out to keep the stored one.
    pub secret: Option<String>,
}

fn yes() -> bool {
    true
}

/// What a sync did.
#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncDto {
    /// `imported` or `unchanged`.
    pub status: String,
    /// The artefact or build read.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub artifact: Option<String>,
    pub files: usize,
    pub matched: usize,
    pub recorded: u64,
    pub duplicates: usize,
    pub unmatched: usize,
    pub ambiguous: usize,
}

async fn connection(state: &AppState, project: Uuid) -> ApiResult<CiConnection> {
    state
        .store
        .get_ci(project)
        .await?
        .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "CI connection not found"))
}

async fn open_secret(state: &AppState, project: Uuid) -> ApiResult<String> {
    let (nonce, ciphertext) = state.store.ci_secret(project).await?;
    state.secrets.open(&nonce, &ciphertext).map_err(|e| {
        tracing::error!(error = %e, "cannot open a CI token");
        ApiError::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            "the stored token could not be read; enter it again",
        )
    })
}

/// `GET /projects/{projectId}/ci`
pub async fn get(
    State(state): State<AppState>,
    ApiPath(project): ApiPath<Uuid>,
) -> ApiResult<Json<CiDto>> {
    Ok(Json((&connection(&state, project).await?).into()))
}

/// `PUT /projects/{projectId}/ci`: creates (201) or replaces.
pub async fn save(
    State(state): State<AppState>,
    identity: Identity,
    ApiPath(project): ApiPath<Uuid>,
    ApiJson(input): ApiJson<CiInput>,
) -> ApiResult<(StatusCode, Json<CiDto>)> {
    if !ci::PROVIDERS.contains(&input.provider.as_str()) {
        return Err(ApiError::unprocessable(format!(
            "provider: choose one of {}",
            ci::PROVIDERS.join(", ")
        )));
    }
    let repository = input.repository.trim().to_owned();
    if !ci::repository_ok(&input.provider, &repository) {
        return Err(ApiError::unprocessable(
            if input.provider == "azure-pipelines" {
                "repository: use organization/project"
            } else {
                "repository: use owner/repository"
            },
        ));
    }
    let artifact_name = input.artifact_name.trim().to_owned();
    check_len("artifactName", &artifact_name, 1, 100)?;
    if artifact_name.chars().any(char::is_control) {
        return Err(ApiError::unprocessable(
            "artifactName: no control characters",
        ));
    }
    let base_url = match input
        .base_url
        .as_deref()
        .map(str::trim)
        .filter(|b| !b.is_empty())
    {
        Some(b) => {
            check_len("baseUrl", b, 1, 2048)?;
            egress::check(b, state.egress)
                .await
                .map_err(|e| ApiError::unprocessable(format!("baseUrl: {e}")))?;
            Some(b.trim_end_matches('/').to_owned())
        }
        None => None,
    };
    let existing = state.store.get_ci(project).await?;
    let secret = match input
        .secret
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        Some(s) => {
            check_len("secret", s, 1, 4096)?;
            Some(state.secrets.seal(s).map_err(|e| {
                tracing::error!(error = %e, "cannot seal a CI token");
                ApiError::new(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "the token could not be stored",
                )
            })?)
        }
        None if existing.is_some() => None,
        None => return Err(ApiError::unprocessable("secret: enter the token")),
    };
    let fields = CiFields {
        provider: input.provider,
        base_url,
        repository,
        artifact_name,
        format: input.format.as_str().to_owned(),
        enabled: input.enabled,
    };
    let saved = state
        .store
        .save_ci(
            project,
            &fields,
            secret.as_ref(),
            identity.subject.as_deref(),
        )
        .await?;
    let status = if existing.is_some() {
        StatusCode::OK
    } else {
        StatusCode::CREATED
    };
    Ok((status, Json((&saved).into())))
}

/// `DELETE /projects/{projectId}/ci`
pub async fn delete(
    State(state): State<AppState>,
    ApiPath(project): ApiPath<Uuid>,
) -> ApiResult<StatusCode> {
    state.store.delete_ci(project).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Reads the latest artefact once and imports it; the outcome is stored on the connection either way.
pub async fn sync_project(state: &AppState, project: Uuid) -> ApiResult<SyncDto> {
    let conn = connection(state, project).await?;
    match run(state, &conn).await {
        Ok(result) => {
            let status = result.status.clone();
            let _ = state
                .store
                .record_ci_sync(project, &status, result.artifact.as_deref(), None)
                .await;
            Ok(result)
        }
        Err(message) => {
            let _ = state
                .store
                .record_ci_sync(project, "failed", None, Some(&message))
                .await;
            Err(ApiError::new(StatusCode::BAD_GATEWAY, message))
        }
    }
}

async fn get_ok(
    url: &str,
    headers: &[(&str, String)],
    max: usize,
    state: &AppState,
) -> Result<Vec<u8>, String> {
    let answer = egress::fetch(url, headers, max, state.egress, state.ci_timeout).await?;
    if answer.status != 200 {
        return Err(ci::explain(answer.status));
    }
    Ok(answer.body)
}

async fn run(state: &AppState, conn: &CiConnection) -> Result<SyncDto, String> {
    let token = open_secret(state, conn.project_id)
        .await
        .map_err(|e| e.detail)?;
    let base = conn
        .base_url
        .as_deref()
        .unwrap_or_else(|| ci::default_base(&conn.provider));
    let headers = ci::auth_headers(&conn.provider, &token);
    let list = get_ok(
        &ci::list_url(&conn.provider, base, &conn.repository, &conn.artifact_name)?,
        &headers,
        egress::MAX_BODY,
        state,
    )
    .await?;
    let Some((id, download)) = ci::parse_list(&conn.provider, &list)? else {
        return Err(format!(
            "there is no artefact named \"{}\" yet",
            conn.artifact_name
        ));
    };
    if conn.last_artifact.as_deref() == Some(id.as_str()) {
        return Ok(SyncDto {
            status: "unchanged".into(),
            artifact: Some(id),
            ..Default::default()
        });
    }
    let download = match download {
        Some(d) => d,
        None => {
            let body = get_ok(
                &ci::azure_artifact_url(base, &conn.repository, &id, &conn.artifact_name)?,
                &headers,
                egress::MAX_BODY,
                state,
            )
            .await?;
            ci::parse_azure_artifact(&body)?.ok_or_else(|| {
                format!("the build has no artefact named \"{}\"", conn.artifact_name)
            })?
        }
    };
    let archive = get_ok(&download, &headers, ci::MAX_ARCHIVE, state).await?;
    let format = if conn.format == "cucumber" {
        ResultFormat::Cucumber
    } else {
        ResultFormat::Junit
    };
    let files = ci::extract(&archive, format)?;
    if files.is_empty() {
        return Err(format!(
            "the artefact has no {} file",
            if conn.format == "cucumber" {
                ".json"
            } else {
                ".xml"
            }
        ));
    }
    let mut out = SyncDto {
        status: "imported".into(),
        artifact: Some(id.clone()),
        files: files.len(),
        ..Default::default()
    };
    let mut problems = Vec::new();
    for (name, bytes) in &files {
        let source = format!("{} {}: {name}", conn.provider, conn.repository);
        match import_bytes(state, conn.project_id, format, bytes, &source, false).await {
            Ok(r) => {
                out.matched += r.matched;
                out.recorded += r.recorded;
                out.duplicates += r.duplicates;
                out.unmatched += r.unmatched.len();
                out.ambiguous += r.ambiguous.len();
            }
            Err(e) => problems.push(format!("{name}: {}", e.detail)),
        }
    }
    if !problems.is_empty() {
        return Err(problems.join("; "));
    }
    Ok(out)
}

/// `POST /projects/{projectId}/ci/sync`: reads the latest artefact now.
pub async fn sync(
    State(state): State<AppState>,
    ApiPath(project): ApiPath<Uuid>,
) -> ApiResult<Json<SyncDto>> {
    Ok(Json(sync_project(&state, project).await?))
}

/// Every ten minutes, every enabled connection reads its latest artefact. A failure is on the connection.
pub fn spawn_worker(state: AppState) {
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(std::time::Duration::from_secs(600));
        tick.tick().await;
        loop {
            tick.tick().await;
            let Ok(all) = state.store.enabled_ci().await else {
                continue;
            };
            for conn in all {
                let _ = sync_project(&state, conn.project_id).await;
            }
        }
    });
}
