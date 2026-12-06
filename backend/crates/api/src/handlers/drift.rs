//! Drift detection (ADR 0057): compare a source with the model, keep the findings, change nothing.

use axum::extract::State;
use axum::Json;
use chrono::{DateTime, Utc};
use serde::Serialize;
use uuid::Uuid;

use crate::arch_drift::{self, Finding};
use crate::arch_import::{self, ParseError};
use crate::error::{ApiError, ApiResult};
use crate::extract::{ApiJson, ApiPath};
use crate::handlers::imports::SourceInput;
use crate::AppState;

/// `DriftReport`.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportDto {
    pub compared_at: DateTime<Utc>,
    pub source_format: String,
    pub added: usize,
    pub removed: usize,
    pub changed: usize,
    pub findings: Vec<Finding>,
}

fn report(at: DateTime<Utc>, format: String, findings: Vec<Finding>) -> ReportDto {
    let n = |c: &str| findings.iter().filter(|f| f.change == c).count();
    ReportDto {
        compared_at: at,
        source_format: format,
        added: n("added"),
        removed: n("removed"),
        changed: n("changed"),
        findings,
    }
}

/// `POST /threat-models/{id}/drift`: compares and stores the findings.
pub async fn compare(
    State(state): State<AppState>,
    ApiPath(tm): ApiPath<Uuid>,
    ApiJson(input): ApiJson<SourceInput>,
) -> ApiResult<Json<ReportDto>> {
    let parsed = arch_import::parse(input.format, &input.content).map_err(|e| match e {
        ParseError::TooLarge => {
            ApiError::new(axum::http::StatusCode::PAYLOAD_TOO_LARGE, e.to_string())
        }
        e => ApiError::unprocessable(e.to_string()),
    })?;
    let agg = state.store.load_threat_model(tm).await?;
    let findings = arch_drift::diff(&agg.arch, &parsed.proposal);
    let format = format!("{:?}", input.format).to_lowercase();
    state
        .store
        .save_drift(
            tm,
            &format,
            &serde_json::to_value(&findings).map_err(|e| ApiError::unprocessable(e.to_string()))?,
        )
        .await?;
    Ok(Json(report(Utc::now(), format, findings)))
}

/// `GET /threat-models/{id}/drift`: the last comparison, `404` when none was made.
pub async fn last(
    State(state): State<AppState>,
    ApiPath(tm): ApiPath<Uuid>,
) -> ApiResult<Json<ReportDto>> {
    let (at, format, v) = state.store.get_drift(tm).await?.ok_or_else(|| {
        ApiError::new(
            axum::http::StatusCode::NOT_FOUND,
            "no comparison has been made",
        )
    })?;
    let findings: Vec<Finding> =
        serde_json::from_value(v).map_err(|e| ApiError::unprocessable(e.to_string()))?;
    Ok(Json(report(at, format, findings)))
}
