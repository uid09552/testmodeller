//! Import of an architecture from a file or a list (ADR 0056). The preview parses and returns a proposal;
//! nothing is saved until the client posts the proposal it kept to accept (AGENTS.md rule 8).
//!
//! Under `/threat-models/{id}` (tenant guard). Names that resolve to nothing are `422`, names that are taken `409`.

use std::collections::HashSet;

use axum::extract::State;
use axum::Json;
use serde::{Deserialize, Serialize};
use tm_domain::threat::{self as t, ArchComponentFields, FlowFields, ZoneFields};
use tm_storage::{NewArchitecture, NewComponent, NewFlow};
use uuid::Uuid;

use crate::arch_import::{self, Format, ParseError, Proposal};
use crate::error::{ApiError, ApiResult};
use crate::extract::{ApiJson, ApiPath};
use crate::AppState;

fn refuse(e: ParseError) -> ApiError {
    match e {
        ParseError::TooLarge => {
            ApiError::new(axum::http::StatusCode::PAYLOAD_TOO_LARGE, e.to_string())
        }
        e => ApiError::unprocessable(e.to_string()),
    }
}

/// Body of `POST …/imports/preview`: `ImportSource`.
#[derive(Debug, Deserialize)]
pub struct SourceInput {
    pub format: Format,
    pub content: String,
}

/// `ImportPreview`.
#[derive(Debug, Serialize)]
pub struct PreviewDto {
    pub proposal: Proposal,
    pub warnings: Vec<String>,
}

fn key(s: &str) -> String {
    s.trim().to_lowercase()
}

/// `POST /threat-models/{id}/imports/preview`
pub async fn preview(
    State(state): State<AppState>,
    ApiPath(tm): ApiPath<Uuid>,
    ApiJson(input): ApiJson<SourceInput>,
) -> ApiResult<Json<PreviewDto>> {
    let mut parsed = arch_import::parse(input.format, &input.content).map_err(refuse)?;
    let agg = state.store.load_threat_model(tm).await?;
    let comps: HashSet<String> = agg
        .arch
        .components
        .iter()
        .map(|c| key(&c.fields.name))
        .collect();
    let zones: HashSet<String> = agg.arch.zones.iter().map(|z| key(&z.fields.name)).collect();
    let p = &mut parsed.proposal;
    let before = (p.zones.len(), p.components.len());
    p.zones.retain(|z| !zones.contains(&key(&z.name)));
    p.components.retain(|c| !comps.contains(&key(&c.name)));
    if p.zones.len() < before.0 {
        parsed.warnings.push(format!(
            "{} zones already exist and were left out; components keep their zone by name.",
            before.0 - p.zones.len()
        ));
    }
    if p.components.len() < before.1 {
        parsed.warnings.push(format!(
            "{} components already exist and were left out.",
            before.1 - p.components.len()
        ));
    }
    Ok(Json(PreviewDto {
        proposal: parsed.proposal,
        warnings: parsed.warnings,
    }))
}

/// `ImportResult`.
#[derive(Debug, Serialize)]
pub struct ResultDto {
    pub zones: usize,
    pub components: usize,
    pub flows: usize,
}

/// `POST /threat-models/{id}/imports/accept`: creates what the proposal lists, in one transaction.
pub async fn accept(
    State(state): State<AppState>,
    ApiPath(tm): ApiPath<Uuid>,
    ApiJson(input): ApiJson<Proposal>,
) -> ApiResult<Json<ResultDto>> {
    let p = arch_import::validate(input).map_err(refuse)?.proposal;
    let result = ResultDto {
        zones: p.zones.len(),
        components: p.components.len(),
        flows: p.flows.len(),
    };
    let arch = NewArchitecture {
        zones: p
            .zones
            .into_iter()
            .map(|z| ZoneFields {
                name: z.name,
                description: z.description,
                kind: z.kind,
                trust_level: z.trust_level,
            })
            .collect(),
        assets: vec![],
        components: p
            .components
            .into_iter()
            .map(|c| NewComponent {
                services: c.services.into_iter().map(import_service).collect(),
                zone: c.zone,
                assets: vec![],
                fields: ArchComponentFields {
                    name: c.name,
                    description: c.description,
                    component_type: c.component_type,
                    owner: None,
                    technology: c.technology,
                    criticality: None,
                    internet_facing: c.internet_facing,
                    zone_id: None,
                    linked_component_id: None,
                    linked_feature_id: None,
                    linked_threat_model_id: None,
                    asset_ids: vec![],
                },
            })
            .collect(),
        flows: p
            .flows
            .into_iter()
            .map(|f| {
                let (protocol, protocol_text) =
                    tm_domain::threat::protocols::normalize(f.protocol.as_deref(), None);
                (f, protocol, protocol_text)
            })
            .map(|(f, protocol, protocol_text)| NewFlow {
                source: f.source,
                target: f.target,
                assets: vec![],
                fields: FlowFields {
                    source_id: Uuid::nil(),
                    target_id: Uuid::nil(),
                    relationship: f.relationship,
                    label: f.label,
                    protocol,
                    protocol_text,
                    port: f.port,
                    protocol_version: f.protocol_version,
                    target_service_id: None,
                    bidirectional: false,
                    authentication: f.authentication.unwrap_or_else(|| "unknown".into()),
                    encrypted: f.encrypted.unwrap_or(t::TriState::Unknown),
                    asset_ids: vec![],
                    data_classification: None,
                    authorization_model: None,
                    entry_point: false,
                },
            })
            .collect(),
    };
    state.store.apply_imported_architecture(tm, arch).await?;
    Ok(Json(result))
}

/// A proposed service as stored: the protocol is matched to the catalogue and an administrative protocol marks an
/// admin service. The component id is set where it is inserted.
fn import_service(sv: crate::arch_import::ServiceIn) -> tm_domain::threat::services::ServiceFields {
    use tm_domain::threat::{protocols, services::ServicePurpose};
    let (protocol, protocol_text) = protocols::normalize(sv.protocol.as_deref(), None);
    let admin = protocols::info(protocol.as_deref()).is_some_and(|p| p.admin);
    tm_domain::threat::services::ServiceFields {
        component_id: Uuid::nil(),
        name: sv.name,
        protocol,
        protocol_text,
        port: sv.port,
        exposure: sv.exposure,
        authentication: sv.authentication.unwrap_or_else(|| "unknown".into()),
        purpose: if admin {
            ServicePurpose::Admin
        } else {
            ServicePurpose::Business
        },
    }
}
