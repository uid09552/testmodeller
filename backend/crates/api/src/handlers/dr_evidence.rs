//! Evidence files of a disaster recovery plan (ADR 0080): `/projects/{id}/dr/evidence…`.
//!
//! The project is in the path, so the tenant guard covers it. `targetId` arrives in the query, so it is checked with
//! `require_tenant` and then against the same IT service. A file is only ever served as a download (attachment,
//! `nosniff`, sandboxed), never rendered; the log keeps ids, never names or content.

use std::io::{Cursor, Write};

use axum::body::Bytes;
use axum::extract::State;
use axum::http::{header, HeaderName, StatusCode};
use axum::Json;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tm_domain::dr::{ItemKind, Run};
use tm_storage::{DrEvidence, NewEvidence, TenantScope};
use uuid::Uuid;

use crate::auth::Identity;
use crate::error::{ApiError, ApiResult};
use crate::evidence;
use crate::extract::{ApiPath, ApiQuery};
use crate::tenant_guard::require_tenant;
use crate::AppState;

/// What can carry evidence, in the spelling of the API.
fn target_kind(s: &str) -> ApiResult<(&'static str, ItemKind)> {
    match s {
        "run" => Ok(("run", ItemKind::Run)),
        "test" => Ok(("test", ItemKind::Test)),
        "action_item" => Ok(("action_item", ItemKind::ActionItem)),
        _ => Err(ApiError::unprocessable(
            "targetKind must be run, test or action_item",
        )),
    }
}

/// A stored file as the API shows it (never its bytes).
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EvidenceDto {
    id: Uuid,
    target_kind: String,
    target_id: Uuid,
    #[serde(skip_serializing_if = "Option::is_none")]
    step_id: Option<Uuid>,
    name: String,
    content_type: String,
    size_bytes: i32,
    sha256: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    uploaded_by: Option<String>,
    created_at: DateTime<Utc>,
}

impl From<DrEvidence> for EvidenceDto {
    fn from(e: DrEvidence) -> Self {
        Self {
            id: e.id,
            target_kind: e.target_kind,
            target_id: e.target_id,
            step_id: e.step_id,
            name: e.name,
            content_type: e.content_type,
            size_bytes: e.size_bytes,
            sha256: e.sha256,
            uploaded_by: e.uploaded_by,
            created_at: e.created_at,
        }
    }
}

/// Query of the list and the upload.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct TargetQuery {
    target_kind: Option<String>,
    target_id: Option<Uuid>,
    step_id: Option<Uuid>,
    name: Option<String>,
}

async fn audit(state: &AppState, identity: &Identity, service: Uuid, action: &str, id: Uuid) {
    if let Err(e) = state
        .store
        .dr_audit(
            &identity.tenant,
            service,
            identity.subject.as_deref(),
            action,
            "evidence file",
            Some(id),
        )
        .await
    {
        tracing::error!(error = %e, %service, "cannot write a DR audit entry");
    }
}

/// Checks that the target exists in this IT service (and the step in the run).
async fn checked_target(
    state: &AppState,
    identity: &Identity,
    service: Uuid,
    kind: &str,
    id: Uuid,
    step: Option<Uuid>,
) -> ApiResult<&'static str> {
    let (kind_str, item_kind) = target_kind(kind)?;
    require_tenant(state, identity, TenantScope::DrItem, id).await?;
    let item = state.store.get_dr_item(service, item_kind, id).await?;
    if let Some(step) = step {
        if item_kind != ItemKind::Run {
            return Err(ApiError::unprocessable("only a run has steps"));
        }
        let run: Run = serde_json::from_value(item.data)
            .map_err(|e| ApiError::unprocessable(e.to_string()))?;
        if !run.steps.iter().any(|s| s.id == step) {
            return Err(ApiError::unprocessable("the run has no such step"));
        }
    }
    Ok(kind_str)
}

/// `GET /projects/{id}/dr/evidence?targetKind=&targetId=`
pub async fn list(
    State(state): State<AppState>,
    identity: Identity,
    ApiPath(service): ApiPath<Uuid>,
    ApiQuery(q): ApiQuery<TargetQuery>,
) -> ApiResult<Json<Vec<EvidenceDto>>> {
    state.store.get_dr_service(service).await?;
    let all = match (q.target_kind.as_deref(), q.target_id) {
        (Some(kind), Some(id)) => {
            let kind = checked_target(&state, &identity, service, kind, id, None).await?;
            state
                .store
                .list_dr_evidence(service, Some((kind, id)))
                .await?
        }
        (None, None) => state.store.list_dr_evidence(service, None).await?,
        _ => {
            return Err(ApiError::unprocessable(
                "give targetKind and targetId together",
            ))
        }
    };
    Ok(Json(all.into_iter().map(Into::into).collect()))
}

/// `POST /projects/{id}/dr/evidence?targetKind=&targetId=&stepId=&name=`; the body is the file.
pub async fn upload(
    State(state): State<AppState>,
    identity: Identity,
    ApiPath(service): ApiPath<Uuid>,
    ApiQuery(q): ApiQuery<TargetQuery>,
    body: Bytes,
) -> ApiResult<(StatusCode, Json<EvidenceDto>)> {
    state.store.get_dr_service(service).await?;
    let (Some(kind), Some(target)) = (q.target_kind.as_deref(), q.target_id) else {
        return Err(ApiError::unprocessable(
            "targetKind and targetId are required",
        ));
    };
    let kind = checked_target(&state, &identity, service, kind, target, q.step_id).await?;
    let name = evidence::clean_name(q.name.as_deref().unwrap_or(""));
    let content_type = evidence::check(&name, &body).map_err(|m| {
        if body.len() > evidence::MAX_FILE_BYTES {
            ApiError::new(StatusCode::PAYLOAD_TOO_LARGE, m)
        } else {
            ApiError::unprocessable(m)
        }
    })?;
    let sha256 = format!("{:x}", Sha256::digest(&body));
    let saved = state
        .store
        .create_dr_evidence(
            service,
            &NewEvidence {
                target_kind: kind,
                target_id: target,
                step_id: q.step_id,
                name: &name,
                content_type,
                sha256: &sha256,
                data: &body,
                uploaded_by: identity.subject.as_deref(),
            },
        )
        .await?;
    audit(&state, &identity, service, "upload", saved.id).await;
    Ok((StatusCode::CREATED, Json(saved.into())))
}

type Headers = [(HeaderName, String); 4];

fn download_headers(content_type: &str, name: &str) -> Headers {
    [
        (header::CONTENT_TYPE, content_type.to_owned()),
        (
            header::CONTENT_DISPOSITION,
            format!("attachment; filename=\"{name}\""),
        ),
        (header::X_CONTENT_TYPE_OPTIONS, "nosniff".to_owned()),
        (
            header::CONTENT_SECURITY_POLICY,
            "sandbox; default-src 'none'".to_owned(),
        ),
    ]
}

/// `GET /projects/{id}/dr/evidence/{file}`: the bytes, always as a download.
pub async fn download(
    State(state): State<AppState>,
    identity: Identity,
    ApiPath((service, file)): ApiPath<(Uuid, Uuid)>,
) -> ApiResult<(Headers, Vec<u8>)> {
    let (meta, data) = state.store.get_dr_evidence_data(service, file).await?;
    audit(&state, &identity, service, "download", file).await;
    Ok((download_headers(&meta.content_type, &meta.name), data))
}

/// `DELETE /projects/{id}/dr/evidence/{file}`
pub async fn delete(
    State(state): State<AppState>,
    identity: Identity,
    ApiPath((service, file)): ApiPath<(Uuid, Uuid)>,
) -> ApiResult<StatusCode> {
    state.store.delete_dr_evidence(service, file).await?;
    audit(&state, &identity, service, "delete", file).await;
    Ok(StatusCode::NO_CONTENT)
}

/// `GET /projects/{id}/dr/evidence-package`: every file and a `manifest.csv` (with checksums) in one zip.
pub async fn package(
    State(state): State<AppState>,
    identity: Identity,
    ApiPath(service): ApiPath<Uuid>,
) -> ApiResult<(Headers, Vec<u8>)> {
    state.store.get_dr_service(service).await?;
    let files = state.store.list_dr_evidence(service, None).await?;
    let zip_err = |e: &dyn std::fmt::Display| {
        ApiError::unprocessable(format!("cannot build the package: {e}"))
    };
    let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
    let opts =
        zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    let mut manifest = String::from(
        "file,target kind,target id,step id,name,type,bytes,sha256,uploaded by,uploaded at\n",
    );
    for f in &files {
        let (meta, data) = state.store.get_dr_evidence_data(service, f.id).await?;
        let path = format!(
            "{}/{}/{}-{}",
            meta.target_kind, meta.target_id, meta.id, meta.name
        );
        zip.start_file(&path, opts).map_err(|e| zip_err(&e))?;
        zip.write_all(&data).map_err(|e| zip_err(&e))?;
        manifest.push_str(&format!(
            "{},{},{},{},{},{},{},{},{},{}\n",
            evidence::csv_cell(&path),
            meta.target_kind,
            meta.target_id,
            meta.step_id.map(|s| s.to_string()).unwrap_or_default(),
            evidence::csv_cell(&meta.name),
            meta.content_type,
            meta.size_bytes,
            meta.sha256,
            evidence::csv_cell(meta.uploaded_by.as_deref().unwrap_or("")),
            meta.created_at.to_rfc3339(),
        ));
    }
    zip.start_file("manifest.csv", opts)
        .map_err(|e| zip_err(&e))?;
    zip.write_all(manifest.as_bytes())
        .map_err(|e| zip_err(&e))?;
    let bytes = zip.finish().map_err(|e| zip_err(&e))?.into_inner();
    audit(&state, &identity, service, "export", service).await;
    Ok((
        download_headers("application/zip", "evidence-package.zip"),
        bytes,
    ))
}
