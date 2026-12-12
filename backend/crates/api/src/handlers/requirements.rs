//! Requirement catalogues (standards, benchmarks) and their mapping to a threat model (ADR 0052).
//!
//! Catalogues belong to the tenant: `/requirement-catalogs/{id}` is checked by the tenant guard and
//! storage filters by the caller's tenant. The mapping lives under the threat model; the item in the
//! path is looked up with the tenant, the threats and controls in the body with the threat model.

use std::collections::BTreeMap;

use axum::extract::State;
use axum::http::StatusCode;
use axum::Json;
use serde::{Deserialize, Serialize};
use tm_domain::threat::requirements::{self, CatalogKind, RequirementStatus};
use tm_storage::{Catalog, Mapped, RequirementItem};
use uuid::Uuid;

use crate::auth::Identity;
use crate::dto::check_len;
use crate::error::{ApiError, ApiResult};
use crate::extract::{ApiJson, ApiPath};
use crate::AppState;

/// `RequirementCatalog`.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogDto {
    pub id: Uuid,
    pub name: String,
    pub standard: String,
    pub kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    pub item_count: i64,
}

impl From<Catalog> for CatalogDto {
    fn from(c: Catalog) -> Self {
        Self {
            id: c.id,
            name: c.name,
            standard: c.standard,
            kind: c.kind,
            version: c.version,
            item_count: c.item_count,
        }
    }
}

/// `RequirementItem`.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ItemDto {
    pub id: Uuid,
    #[serde(rename = "ref")]
    pub reference: String,
    pub text: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub level: Option<i32>,
    pub component_types: Vec<String>,
}

impl From<RequirementItem> for ItemDto {
    fn from(i: RequirementItem) -> Self {
        Self {
            id: i.id,
            reference: i.reference,
            text: i.text,
            level: i.level,
            component_types: i.component_types,
        }
    }
}

/// `RequirementCatalogDetail`.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogDetailDto {
    #[serde(flatten)]
    pub catalog: CatalogDto,
    pub items: Vec<ItemDto>,
}

/// Body of `POST /requirement-catalogs`.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogInput {
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub standard: Option<String>,
    #[serde(default)]
    pub kind: Option<String>,
    #[serde(default)]
    pub version: Option<String>,
    /// A built-in starter set (`owasp-asvs`, `pci-dss`, `iso-27001`, `iec-62443`, `owasp-top10`); the items are then not read from `csv`.
    #[serde(default)]
    pub starter: Option<String>,
    /// CSV text: `ref,text,level,componentTypes`.
    #[serde(default)]
    pub csv: Option<String>,
}

/// Body of `POST /requirement-catalogs/{id}/import`.
#[derive(Debug, Deserialize)]
pub struct ImportInput {
    pub csv: String,
}

fn kind_of(s: Option<&str>) -> Result<CatalogKind, ApiError> {
    s.unwrap_or("requirements")
        .parse()
        .map_err(|_| ApiError::unprocessable("kind: choose requirements or benchmark"))
}

fn items_of_csv(csv: &str) -> Result<Vec<requirements::NewItem>, ApiError> {
    check_len("csv", csv, 1, 2_000_000)?;
    requirements::parse_csv(csv).map_err(|e| ApiError::unprocessable(format!("csv: {e}")))
}

/// `GET /requirement-catalogs`
pub async fn list(
    State(state): State<AppState>,
    identity: Identity,
) -> ApiResult<Json<Vec<CatalogDto>>> {
    let all = state.store.list_catalogs(&identity.tenant).await?;
    Ok(Json(all.into_iter().map(Into::into).collect()))
}

/// `POST /requirement-catalogs`: from a starter set or from CSV.
pub async fn create(
    State(state): State<AppState>,
    identity: Identity,
    ApiJson(input): ApiJson<CatalogInput>,
) -> ApiResult<(StatusCode, Json<CatalogDto>)> {
    let (name, standard, version, kind, items) = if let Some(key) = input.starter.as_deref() {
        let s = requirements::starter(key)
            .ok_or_else(|| ApiError::unprocessable("starter: unknown starter set"))?;
        let items = s
            .items
            .iter()
            .map(|(r, t)| requirements::NewItem {
                reference: (*r).to_owned(),
                text: (*t).to_owned(),
                level: None,
                component_types: vec![],
            })
            .collect();
        (
            input.name.clone().unwrap_or_else(|| s.name.to_owned()),
            input
                .standard
                .clone()
                .unwrap_or_else(|| s.standard.to_owned()),
            input.version.clone().or_else(|| Some(s.version.to_owned())),
            CatalogKind::Requirements,
            items,
        )
    } else {
        let csv = input
            .csv
            .as_deref()
            .ok_or_else(|| ApiError::unprocessable("csv: give a starter or CSV text"))?;
        let name = input.name.clone().unwrap_or_default();
        (
            name.clone(),
            input.standard.clone().unwrap_or(name),
            input.version.clone(),
            kind_of(input.kind.as_deref())?,
            items_of_csv(csv)?,
        )
    };
    let name = name.trim();
    check_len("name", name, 1, 200)?;
    check_len(
        "standard",
        input.standard.as_deref().unwrap_or(&standard),
        0,
        200,
    )?;
    let id = state
        .store
        .create_catalog(
            &identity.tenant,
            name,
            standard.trim(),
            kind.as_str(),
            version.as_deref().map(str::trim).filter(|v| !v.is_empty()),
            &items,
            identity.subject.as_deref(),
        )
        .await?;
    let (c, _) = state.store.get_catalog(&identity.tenant, id).await?;
    Ok((StatusCode::CREATED, Json(c.into())))
}

/// `GET /requirement-catalogs/{id}`
pub async fn get(
    State(state): State<AppState>,
    identity: Identity,
    ApiPath(id): ApiPath<Uuid>,
) -> ApiResult<Json<CatalogDetailDto>> {
    let (c, items) = state.store.get_catalog(&identity.tenant, id).await?;
    Ok(Json(CatalogDetailDto {
        catalog: c.into(),
        items: items.into_iter().map(Into::into).collect(),
    }))
}

/// `DELETE /requirement-catalogs/{id}`
pub async fn delete(
    State(state): State<AppState>,
    identity: Identity,
    ApiPath(id): ApiPath<Uuid>,
) -> ApiResult<StatusCode> {
    state.store.delete_catalog(&identity.tenant, id).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// `POST /requirement-catalogs/{id}/import`: adds or updates items from CSV.
pub async fn import(
    State(state): State<AppState>,
    identity: Identity,
    ApiPath(id): ApiPath<Uuid>,
    ApiJson(input): ApiJson<ImportInput>,
) -> ApiResult<Json<CatalogDto>> {
    let items = items_of_csv(&input.csv)?;
    state
        .store
        .import_items(&identity.tenant, id, &items)
        .await?;
    let (c, _) = state.store.get_catalog(&identity.tenant, id).await?;
    Ok(Json(c.into()))
}

/// `RequirementMapping`: an item with where the threat model stands.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MappingDto {
    pub item_id: Uuid,
    pub catalog_id: Uuid,
    pub catalog_name: String,
    pub standard: String,
    pub kind: String,
    #[serde(rename = "ref")]
    pub reference: String,
    pub text: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub level: Option<i32>,
    pub component_types: Vec<String>,
    pub status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
    pub threat_ids: Vec<Uuid>,
    pub control_ids: Vec<Uuid>,
    /// A verified control is linked.
    pub covered: bool,
    /// STRIDE categories this item speaks to (starter sets only, ADR 0078).
    pub stride_categories: Vec<String>,
}

async fn mapped(state: &AppState, identity: &Identity, tm: Uuid) -> ApiResult<Vec<MappingDto>> {
    let agg = state.store.load_threat_model(tm).await?;
    let rows = state
        .store
        .list_requirement_map(&identity.tenant, tm)
        .await?;
    Ok(rows
        .into_iter()
        .map(|m: Mapped| {
            // Links to threats or controls that were deleted since are dropped.
            let threat_ids: Vec<Uuid> = m
                .threat_ids
                .into_iter()
                .filter(|t| agg.threats.iter().any(|x| x.audit.id == *t))
                .collect();
            let control_ids: Vec<Uuid> = m
                .control_ids
                .into_iter()
                .filter(|c| agg.controls.iter().any(|x| x.audit.id == *c))
                .collect();
            MappingDto {
                covered: requirements::covered(&control_ids, &agg.controls),
                stride_categories: requirements::stride_categories(&m.standard, &m.item.reference)
                    .iter()
                    .map(|c| c.as_str().to_owned())
                    .collect(),
                item_id: m.item.id,
                catalog_id: m.catalog_id,
                catalog_name: m.catalog_name,
                standard: m.standard,
                kind: m.kind,
                reference: m.item.reference,
                text: m.item.text,
                level: m.item.level,
                component_types: m.item.component_types,
                status: m.status,
                note: m.note,
                threat_ids,
                control_ids,
            }
        })
        .collect())
}

/// `GET /threat-models/{id}/requirements`
pub async fn mapping(
    State(state): State<AppState>,
    identity: Identity,
    ApiPath(tm): ApiPath<Uuid>,
) -> ApiResult<Json<Vec<MappingDto>>> {
    Ok(Json(mapped(&state, &identity, tm).await?))
}

/// Body of `PUT /threat-models/{id}/requirements/{itemId}`.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MappingInput {
    pub status: RequirementStatus,
    #[serde(default)]
    pub note: Option<String>,
    #[serde(default)]
    pub threat_ids: Vec<Uuid>,
    #[serde(default)]
    pub control_ids: Vec<Uuid>,
}

/// `PUT /threat-models/{id}/requirements/{itemId}`
pub async fn set_mapping(
    State(state): State<AppState>,
    identity: Identity,
    ApiPath((tm, item)): ApiPath<(Uuid, Uuid)>,
    ApiJson(input): ApiJson<MappingInput>,
) -> ApiResult<Json<MappingDto>> {
    let note = input
        .note
        .as_deref()
        .map(str::trim)
        .filter(|n| !n.is_empty());
    if let Some(n) = note {
        check_len("note", n, 1, 2000)?;
    }
    if input.threat_ids.len() > 200 || input.control_ids.len() > 200 {
        return Err(ApiError::unprocessable(
            "at most 200 threats and 200 controls per requirement",
        ));
    }
    state
        .store
        .set_requirement_map(
            &identity.tenant,
            tm,
            item,
            input.status.as_str(),
            note,
            &input.threat_ids,
            &input.control_ids,
            identity.subject.as_deref(),
        )
        .await?;
    mapped(&state, &identity, tm)
        .await?
        .into_iter()
        .find(|m| m.item_id == item)
        .map(Json)
        .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "requirement not found"))
}

/// One catalogue of the report.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportCatalogDto {
    pub catalog_id: Uuid,
    pub name: String,
    pub standard: String,
    pub kind: String,
    pub total: usize,
    /// Items with a verified control linked.
    pub covered: usize,
    pub by_status: BTreeMap<String, usize>,
    /// Items without a verified control.
    pub gaps: Vec<GapDto>,
}

/// An item that is not covered.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GapDto {
    pub item_id: Uuid,
    #[serde(rename = "ref")]
    pub reference: String,
    pub text: String,
    pub status: String,
}

/// `RequirementReport`.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportDto {
    pub catalogs: Vec<ReportCatalogDto>,
}

/// Groups mapped items into the report.
pub fn report_of(rows: &[MappingDto]) -> ReportDto {
    let mut by: Vec<ReportCatalogDto> = Vec::new();
    for m in rows {
        if by.last().is_none_or(|c| c.catalog_id != m.catalog_id) {
            by.push(ReportCatalogDto {
                catalog_id: m.catalog_id,
                name: m.catalog_name.clone(),
                standard: m.standard.clone(),
                kind: m.kind.clone(),
                total: 0,
                covered: 0,
                by_status: BTreeMap::new(),
                gaps: vec![],
            });
        }
        let c = by.last_mut().expect("just pushed");
        c.total += 1;
        *c.by_status.entry(m.status.clone()).or_default() += 1;
        if m.covered {
            c.covered += 1;
        } else {
            c.gaps.push(GapDto {
                item_id: m.item_id,
                reference: m.reference.clone(),
                text: m.text.clone(),
                status: m.status.clone(),
            });
        }
    }
    ReportDto { catalogs: by }
}

/// `GET /threat-models/{id}/requirements/report`: the compliance gaps by standard.
pub async fn report(
    State(state): State<AppState>,
    identity: Identity,
    ApiPath(tm): ApiPath<Uuid>,
) -> ApiResult<Json<ReportDto>> {
    Ok(Json(report_of(&mapped(&state, &identity, tm).await?)))
}
