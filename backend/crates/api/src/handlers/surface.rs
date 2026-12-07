//! Protocol catalogue and attack surface (ADR 0065, ADR 0066). Read only.

use std::collections::BTreeMap;

use axum::extract::State;
use axum::Json;
use serde::Serialize;
use tm_domain::threat::protocols::{self, Protocol, CATALOGUE_VERSION};
use tm_domain::threat::services::{self, Exposure, ServicePurpose};
use uuid::Uuid;

use crate::error::ApiResult;
use crate::extract::ApiPath;
use crate::AppState;

/// `ProtocolCatalogue`.
#[derive(Debug, Serialize)]
pub struct CatalogueDto {
    pub version: u32,
    pub protocols: &'static [Protocol],
}

/// `GET /protocols`: the catalogue, the same for every tenant.
pub async fn protocols() -> Json<CatalogueDto> {
    Json(CatalogueDto {
        version: CATALOGUE_VERSION,
        protocols: protocols::CATALOGUE,
    })
}

/// `SurfaceEntry`.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EntryDto {
    pub service_id: Uuid,
    pub name: String,
    pub component_id: Uuid,
    pub component: String,
    pub protocol: Option<String>,
    pub protocol_text: Option<String>,
    pub port: Option<u16>,
    pub exposure: Exposure,
    pub purpose: ServicePurpose,
    pub authentication: String,
    /// Authentication is none or not documented.
    pub unauthenticated: bool,
    /// `admin-or-debug-service-exposed` when an admin or debug service is reachable from the internet or a partner.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub flag: Option<&'static str>,
}

/// `AttackSurface`.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SurfaceDto {
    pub entries: Vec<EntryDto>,
    pub by_exposure: BTreeMap<String, usize>,
    pub flagged: usize,
}

/// `GET /threat-models/{id}/attack-surface`: every service, most exposed first.
pub async fn attack_surface(
    State(state): State<AppState>,
    ApiPath(tm): ApiPath<Uuid>,
) -> ApiResult<Json<SurfaceDto>> {
    let agg = state.store.load_threat_model(tm).await?;
    let mut by_exposure: BTreeMap<String, usize> =
        ["internet", "partner", "management", "internal"]
            .iter()
            .map(|k| ((*k).to_owned(), 0))
            .collect();
    let entries: Vec<EntryDto> = services::attack_surface(&agg.arch)
        .into_iter()
        .map(|e| {
            let f = &e.service.fields;
            *by_exposure
                .entry(f.exposure.as_str().to_owned())
                .or_default() += 1;
            EntryDto {
                service_id: e.service.audit.id,
                name: f.name.clone(),
                component_id: f.component_id,
                component: e.component.to_owned(),
                protocol: f.protocol.clone(),
                protocol_text: f.protocol_text.clone(),
                port: f.port,
                exposure: f.exposure,
                purpose: f.purpose,
                authentication: f.authentication.clone(),
                unauthenticated: e.unauthenticated,
                flag: e.flag,
            }
        })
        .collect();
    let flagged = entries.iter().filter(|e| e.flag.is_some()).count();
    Ok(Json(SurfaceDto {
        entries,
        by_exposure,
        flagged,
    }))
}
