//! Control patterns and their suggestions for the open threats of a component (ADR 0054).
//!
//! Suggestions are computed on read and never change a threat. Accepting links one threat to the pattern's
//! control (created as *planned* the first time); ratings, status and treatment stay as they are.

use axum::extract::State;
use axum::http::StatusCode;
use axum::Json;
use serde::{Deserialize, Serialize};
use tm_domain::threat::patterns::{self, Pattern};
use uuid::Uuid;

use crate::error::{ApiError, ApiResult};
use crate::extract::{ApiJson, ApiPath};
use crate::AppState;

/// `ControlPattern`.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PatternDto {
    pub key: &'static str,
    pub name: &'static str,
    pub description: &'static str,
    pub component_types: Vec<&'static str>,
    pub categories: Vec<&'static str>,
    pub control_category: &'static str,
    pub control_type: &'static str,
}

fn dto(p: &Pattern) -> PatternDto {
    PatternDto {
        key: p.key,
        name: p.name,
        description: p.description,
        component_types: p.component_types.to_vec(),
        categories: p.categories.iter().map(|c| c.as_str()).collect(),
        control_category: p.category.as_str(),
        control_type: p.control_type.as_str(),
    }
}

/// `GET /control-patterns`: the built-in patterns.
pub async fn list() -> Json<Vec<PatternDto>> {
    Json(patterns::PATTERNS.iter().map(dto).collect())
}

/// `PatternSuggestion`.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SuggestionDto {
    pub pattern_key: &'static str,
    pub name: &'static str,
    /// Open threats on the component the pattern could cover and that are not linked to its control yet.
    pub threat_ids: Vec<Uuid>,
    /// The control of this pattern on the component, when there is one.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub control_id: Option<Uuid>,
}

/// `GET /threat-models/{id}/components/{item}/pattern-suggestions`
pub async fn suggestions(
    State(state): State<AppState>,
    ApiPath((tm, component)): ApiPath<(Uuid, Uuid)>,
) -> ApiResult<Json<Vec<SuggestionDto>>> {
    let agg = state.store.load_threat_model(tm).await?;
    let comp = agg
        .arch
        .components
        .iter()
        .find(|c| c.audit.id == component)
        .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "component not found"))?;
    let linked = state.store.linked_pattern_threats(tm, component).await?;
    let controls = state.store.list_pattern_controls(tm).await?;
    Ok(Json(
        patterns::suggest(comp, &agg.threats, &agg.arch.flows, &linked)
            .into_iter()
            .map(|s| SuggestionDto {
                pattern_key: s.key,
                name: patterns::pattern(s.key).map_or(s.key, |p| p.name),
                threat_ids: s.threat_ids,
                control_id: controls
                    .iter()
                    .find(|c| c.pattern_key == s.key && c.component_ids.contains(&component))
                    .map(|c| c.control_id),
            })
            .collect(),
    ))
}

/// Body of the accept call: `PatternAccept`.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AcceptInput {
    pub pattern_key: String,
    pub threat_id: Uuid,
}

/// `PatternAccepted`.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AcceptedDto {
    pub control_id: Uuid,
    /// The control was created by this call.
    pub created: bool,
}

/// `POST /threat-models/{id}/components/{item}/pattern-suggestions/accept`
pub async fn accept(
    State(state): State<AppState>,
    ApiPath((tm, component)): ApiPath<(Uuid, Uuid)>,
    ApiJson(input): ApiJson<AcceptInput>,
) -> ApiResult<Json<AcceptedDto>> {
    let pattern = patterns::pattern(&input.pattern_key)
        .ok_or_else(|| ApiError::unprocessable("unknown control pattern"))?;
    let (control_id, created) = state
        .store
        .accept_pattern(tm, component, pattern, input.threat_id)
        .await?;
    Ok(Json(AcceptedDto {
        control_id,
        created,
    }))
}

/// `PatternControl`.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PatternControlDto {
    pub control_id: Uuid,
    pub pattern_key: String,
    pub component_ids: Vec<Uuid>,
}

/// `GET /threat-models/{id}/pattern-controls`: where a pattern-based control sits (the diagram marker).
pub async fn controls(
    State(state): State<AppState>,
    ApiPath(tm): ApiPath<Uuid>,
) -> ApiResult<Json<Vec<PatternControlDto>>> {
    Ok(Json(
        state
            .store
            .list_pattern_controls(tm)
            .await?
            .into_iter()
            .map(|c| PatternControlDto {
                control_id: c.control_id,
                pattern_key: c.pattern_key,
                component_ids: c.component_ids,
            })
            .collect(),
    ))
}
