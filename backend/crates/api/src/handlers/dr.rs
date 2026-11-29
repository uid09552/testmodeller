//! Disaster recovery (ADR 0032, docs/specification/10-disaster-recovery.md, openapi-dr.yaml).
//!
//! `/dr/services/{id}/…`: the IT service id is in the path, so the tenant guard covers it, and
//! every id after it is an item of that service which storage looks up together with the
//! service id. Ids in a request body (`disruptionId`, `elementId`, `runbookId`) are checked
//! here with `require_tenant`, then against the same service. Plan content is never logged.

use axum::extract::State;
use axum::http::StatusCode;
use axum::Json;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tm_domain::dr::{
    self, ActionItemInput, DisruptionInput, DrError, ItemKind, Objectives, Readiness,
    ReadinessInput, Run, RunbookInput, ServiceInput, StepState, TestInput,
};
use tm_storage::{DrAudit, DrItem, DrService, TenantScope};
use uuid::Uuid;

use crate::auth::Identity;
use crate::error::{ApiError, ApiResult};
use crate::extract::{ApiJson, ApiPath, IfMatch};
use crate::tenant_guard::require_tenant;
use crate::AppState;

impl From<DrError> for ApiError {
    fn from(e: DrError) -> Self {
        match e {
            DrError::Invalid(m) => Self::unprocessable(m),
            DrError::Conflict(m) => Self::new(StatusCode::CONFLICT, m),
        }
    }
}

/// An IT service as the API shows it.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServiceDto {
    id: Uuid,
    #[serde(flatten)]
    input: ServiceInput,
    version: i32,
    created_at: DateTime<Utc>,
    updated_at: DateTime<Utc>,
}

impl From<DrService> for ServiceDto {
    fn from(s: DrService) -> Self {
        Self {
            id: s.id,
            input: s.input,
            version: s.version,
            created_at: s.created_at,
            updated_at: s.updated_at,
        }
    }
}

/// An item as the API shows it.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ItemDto {
    id: Uuid,
    kind: &'static str,
    version: i32,
    data: Value,
    created_at: DateTime<Utc>,
    updated_at: DateTime<Utc>,
}

impl From<DrItem> for ItemDto {
    fn from(i: DrItem) -> Self {
        Self {
            id: i.id,
            kind: i.kind.as_str(),
            version: i.version,
            data: i.data,
            created_at: i.created_at,
            updated_at: i.updated_at,
        }
    }
}

/// A recovery run: the stored run with its id and version.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunDto {
    id: Uuid,
    version: i32,
    #[serde(flatten)]
    run: Run,
}

fn run_dto(i: DrItem) -> ApiResult<RunDto> {
    Ok(RunDto {
        id: i.id,
        version: i.version,
        run: parse(&i)?,
    })
}

/// Reads a stored item back into its type. A failure is a server problem: the data was
/// validated when it was stored.
fn parse<T: serde::de::DeserializeOwned>(i: &DrItem) -> ApiResult<T> {
    serde_json::from_value(i.data.clone()).map_err(|_| {
        tracing::error!(item = %i.id, "a stored DR item no longer parses");
        ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "internal error")
    })
}

fn kind_of(segment: &str) -> ApiResult<ItemKind> {
    ItemKind::from_path(segment).ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "not found"))
}

/// Writes an audit entry. A failure is logged (without content) and does not undo the change.
async fn audit(
    state: &AppState,
    identity: &Identity,
    service: Uuid,
    action: &str,
    entity: &str,
    entity_id: Option<Uuid>,
) {
    if let Err(e) = state
        .store
        .dr_audit(
            &identity.tenant,
            service,
            identity.subject.as_deref(),
            action,
            entity,
            entity_id,
        )
        .await
    {
        tracing::error!(error = %e, %service, "cannot write a DR audit entry");
    }
}

// ---- services --------------------------------------------------------------------------

/// `GET /dr/services`
pub async fn list_services(
    State(state): State<AppState>,
    identity: Identity,
) -> ApiResult<Json<Vec<ServiceDto>>> {
    let all = state.store.list_dr_services(&identity.tenant).await?;
    Ok(Json(all.into_iter().map(Into::into).collect()))
}

/// `POST /dr/services`
pub async fn create_service(
    State(state): State<AppState>,
    identity: Identity,
    ApiJson(mut input): ApiJson<ServiceInput>,
) -> ApiResult<(StatusCode, Json<ServiceDto>)> {
    input.validate()?;
    let s = state
        .store
        .create_dr_service(&identity.tenant, &input, identity.subject.as_deref())
        .await?;
    audit(&state, &identity, s.id, "create", "IT service", Some(s.id)).await;
    Ok((StatusCode::CREATED, Json(s.into())))
}

/// `GET /dr/services/{id}`
pub async fn get_service(
    State(state): State<AppState>,
    ApiPath(id): ApiPath<Uuid>,
) -> ApiResult<Json<ServiceDto>> {
    Ok(Json(state.store.get_dr_service(id).await?.into()))
}

/// `PATCH /dr/services/{id}`: the objectives may not drop below an element's.
pub async fn update_service(
    State(state): State<AppState>,
    identity: Identity,
    ApiPath(id): ApiPath<Uuid>,
    IfMatch(version): IfMatch,
    ApiJson(mut input): ApiJson<ServiceInput>,
) -> ApiResult<Json<ServiceDto>> {
    input.validate()?;
    for e in state
        .store
        .list_dr_items(id, ItemKind::Element, false)
        .await?
    {
        let element: dr::ElementInput = parse(&e)?;
        element
            .fits(input.objectives())
            .map_err(|m| ApiError::from(m).with_element(&element.name))?;
    }
    let s = state.store.update_dr_service(id, &input, version).await?;
    audit(&state, &identity, id, "update", "IT service", Some(id)).await;
    Ok(Json(s.into()))
}

impl ApiError {
    fn with_element(mut self, name: &str) -> Self {
        self.detail = format!("element \"{name}\": {}", self.detail);
        self
    }
}

/// `DELETE /dr/services/{id}`
pub async fn delete_service(
    State(state): State<AppState>,
    identity: Identity,
    ApiPath(id): ApiPath<Uuid>,
) -> ApiResult<StatusCode> {
    state.store.delete_dr_service(id).await?;
    audit(&state, &identity, id, "delete", "IT service", Some(id)).await;
    Ok(StatusCode::NO_CONTENT)
}

/// `GET /dr/services/{id}/audit`
pub async fn audit_log(
    State(state): State<AppState>,
    identity: Identity,
    ApiPath(id): ApiPath<Uuid>,
) -> ApiResult<Json<Vec<AuditDto>>> {
    let all = state.store.list_dr_audit(&identity.tenant, id).await?;
    Ok(Json(all.into_iter().map(Into::into).collect()))
}

/// One audit entry.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AuditDto {
    id: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    actor: Option<String>,
    action: String,
    entity: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    entity_id: Option<Uuid>,
    at: DateTime<Utc>,
}

impl From<DrAudit> for AuditDto {
    fn from(a: DrAudit) -> Self {
        Self {
            id: a.id,
            actor: a.actor,
            action: a.action,
            entity: a.entity,
            entity_id: a.entity_id,
            at: a.at,
        }
    }
}

// ---- readiness and cockpit --------------------------------------------------------------

/// Readiness of one service from its items.
fn readiness_of(service: &DrService, items: &[DrItem]) -> Readiness {
    fn of<T: serde::de::DeserializeOwned>(items: &[DrItem], kind: ItemKind) -> Vec<(Uuid, T)> {
        items
            .iter()
            .filter(|i| i.kind == kind)
            .filter_map(|i| {
                serde_json::from_value(i.data.clone())
                    .ok()
                    .map(|d| (i.id, d))
            })
            .collect()
    }
    let disruptions: Vec<(Uuid, DisruptionInput)> = of(items, ItemKind::Disruption);
    let runbooks: Vec<(Uuid, RunbookInput)> = of(items, ItemKind::Runbook);
    let tests: Vec<(Uuid, TestInput)> = of(items, ItemKind::Test);
    let actions: Vec<(Uuid, ActionItemInput)> = of(items, ItemKind::ActionItem);
    dr::readiness(&ReadinessInput {
        objectives: service.input.objectives(),
        disruptions: &disruptions,
        runbooks: &runbooks,
        tests: &tests,
        actions: &actions,
        today: Utc::now().date_naive(),
    })
}

const READINESS_KINDS: [ItemKind; 4] = [
    ItemKind::Disruption,
    ItemKind::Runbook,
    ItemKind::Test,
    ItemKind::ActionItem,
];

/// Readiness answer.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadinessDto {
    service_id: Uuid,
    #[serde(flatten)]
    readiness: Readiness,
}

/// `GET /dr/services/{id}/readiness`
pub async fn readiness(
    State(state): State<AppState>,
    identity: Identity,
    ApiPath(id): ApiPath<Uuid>,
) -> ApiResult<Json<ReadinessDto>> {
    let service = state.store.get_dr_service(id).await?;
    let items: Vec<DrItem> = state
        .store
        .list_dr_items_of_tenant(&identity.tenant, &READINESS_KINDS)
        .await?
        .into_iter()
        .filter(|i| i.service_id == id)
        .collect();
    Ok(Json(ReadinessDto {
        service_id: id,
        readiness: readiness_of(&service, &items),
    }))
}

/// One row of the cockpit.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CockpitRow {
    service_id: Uuid,
    name: String,
    criticality: dr::Criticality,
    score: u8,
    gap_count: usize,
}

/// The cockpit answer.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CockpitDto {
    average_score: u32,
    services: Vec<CockpitRow>,
}

/// `GET /dr/cockpit`: only the caller's tenant is read.
pub async fn cockpit(
    State(state): State<AppState>,
    identity: Identity,
) -> ApiResult<Json<CockpitDto>> {
    let services = state.store.list_dr_services(&identity.tenant).await?;
    let items = state
        .store
        .list_dr_items_of_tenant(&identity.tenant, &READINESS_KINDS)
        .await?;
    let rows: Vec<CockpitRow> = services
        .iter()
        .map(|s| {
            let own: Vec<DrItem> = items
                .iter()
                .filter(|i| i.service_id == s.id)
                .cloned()
                .collect();
            let r = readiness_of(s, &own);
            CockpitRow {
                service_id: s.id,
                name: s.input.name.clone(),
                criticality: s.input.criticality,
                score: r.score,
                gap_count: r.gaps.len(),
            }
        })
        .collect();
    let average_score = if rows.is_empty() {
        0
    } else {
        rows.iter().map(|r| r.score as u32).sum::<u32>() / rows.len() as u32
    };
    Ok(Json(CockpitDto {
        average_score,
        services: rows,
    }))
}

// ---- items --------------------------------------------------------------------------------

/// Validates `body` as `kind` and checks what it refers to: each id must belong to the
/// caller's tenant (`require_tenant`, 404 otherwise) and to this same IT service (422).
async fn checked(
    state: &AppState,
    identity: &Identity,
    service: &DrService,
    kind: ItemKind,
    body: Value,
) -> ApiResult<Value> {
    let objectives: Objectives = service.input.objectives();
    let n = dr::normalize(kind, body, objectives)?;
    for (ref_kind, id) in &n.references {
        require_tenant(state, identity, TenantScope::DrItem, *id).await?;
        if !state
            .store
            .dr_item_exists(service.id, *ref_kind, *id)
            .await?
        {
            return Err(ApiError::unprocessable(format!(
                "{} {id} is not part of this IT service",
                ref_kind.entity()
            )));
        }
    }
    Ok(n.data)
}

/// `GET /dr/services/{id}/{kind}`
pub async fn list_items(
    State(state): State<AppState>,
    ApiPath((service, kind)): ApiPath<(Uuid, String)>,
) -> ApiResult<Json<Vec<ItemDto>>> {
    let kind = kind_of(&kind)?;
    let all = state.store.list_dr_items(service, kind, false).await?;
    Ok(Json(all.into_iter().map(Into::into).collect()))
}

/// `POST /dr/services/{id}/{kind}`
pub async fn create_item(
    State(state): State<AppState>,
    identity: Identity,
    ApiPath((service_id, kind)): ApiPath<(Uuid, String)>,
    ApiJson(body): ApiJson<Value>,
) -> ApiResult<(StatusCode, Json<ItemDto>)> {
    let kind = kind_of(&kind)?;
    let service = state.store.get_dr_service(service_id).await?;
    let data = checked(&state, &identity, &service, kind, body).await?;
    let created = state.store.create_dr_item(service_id, kind, &data).await?;
    audit(
        &state,
        &identity,
        service_id,
        "create",
        kind.entity(),
        Some(created.id),
    )
    .await;
    Ok((StatusCode::CREATED, Json(created.into())))
}

/// `GET /dr/services/{id}/{kind}/{item}`
pub async fn get_item(
    State(state): State<AppState>,
    ApiPath((service, kind, id)): ApiPath<(Uuid, String, Uuid)>,
) -> ApiResult<Json<ItemDto>> {
    let kind = kind_of(&kind)?;
    Ok(Json(
        state.store.get_dr_item(service, kind, id).await?.into(),
    ))
}

/// `PUT /dr/services/{id}/{kind}/{item}`
pub async fn replace_item(
    State(state): State<AppState>,
    identity: Identity,
    ApiPath((service_id, kind, id)): ApiPath<(Uuid, String, Uuid)>,
    ApiJson(body): ApiJson<Value>,
) -> ApiResult<Json<ItemDto>> {
    let kind = kind_of(&kind)?;
    let service = state.store.get_dr_service(service_id).await?;
    let data = checked(&state, &identity, &service, kind, body).await?;
    let saved = state
        .store
        .replace_dr_item(service_id, kind, id, &data, None)
        .await?;
    audit(
        &state,
        &identity,
        service_id,
        "update",
        kind.entity(),
        Some(id),
    )
    .await;
    Ok(Json(saved.into()))
}

/// `DELETE /dr/services/{id}/{kind}/{item}`
pub async fn delete_item(
    State(state): State<AppState>,
    identity: Identity,
    ApiPath((service_id, kind, id)): ApiPath<(Uuid, String, Uuid)>,
) -> ApiResult<StatusCode> {
    let kind = kind_of(&kind)?;
    state.store.delete_dr_item(service_id, kind, id).await?;
    audit(
        &state,
        &identity,
        service_id,
        "delete",
        kind.entity(),
        Some(id),
    )
    .await;
    Ok(StatusCode::NO_CONTENT)
}

// ---- recovery runs --------------------------------------------------------------------------

/// `GET /dr/services/{id}/runs`
pub async fn list_runs(
    State(state): State<AppState>,
    ApiPath(service): ApiPath<Uuid>,
) -> ApiResult<Json<Vec<RunDto>>> {
    let all = state
        .store
        .list_dr_items(service, ItemKind::Run, true)
        .await?;
    Ok(Json(
        all.into_iter().map(run_dto).collect::<ApiResult<_>>()?,
    ))
}

/// `GET /dr/services/{id}/runs/{run}`
pub async fn get_run(
    State(state): State<AppState>,
    ApiPath((service, id)): ApiPath<(Uuid, Uuid)>,
) -> ApiResult<Json<RunDto>> {
    Ok(Json(run_dto(
        state.store.get_dr_item(service, ItemKind::Run, id).await?,
    )?))
}

/// Body of declare.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct DeclareInput {
    runbook_id: Uuid,
}

/// `POST /dr/services/{id}/runs`
pub async fn declare_run(
    State(state): State<AppState>,
    identity: Identity,
    ApiPath(service_id): ApiPath<Uuid>,
    ApiJson(input): ApiJson<DeclareInput>,
) -> ApiResult<(StatusCode, Json<RunDto>)> {
    require_tenant(&state, &identity, TenantScope::DrItem, input.runbook_id).await?;
    let runbook_item = state
        .store
        .get_dr_item(service_id, ItemKind::Runbook, input.runbook_id)
        .await?;
    let runbook: RunbookInput = parse(&runbook_item)?;
    let run = Run::declare(
        runbook_item.id,
        &runbook,
        identity.subject.as_deref(),
        Utc::now(),
    )?;
    let data = serde_json::to_value(&run).map_err(|e| ApiError::unprocessable(e.to_string()))?;
    let created = state
        .store
        .create_dr_item(service_id, ItemKind::Run, &data)
        .await?;
    audit(
        &state,
        &identity,
        service_id,
        "declare",
        "recovery run",
        Some(created.id),
    )
    .await;
    Ok((StatusCode::CREATED, Json(run_dto(created)?)))
}

/// Body of a step transition.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TransitionInput {
    state: StepState,
    note: Option<String>,
}

/// `POST /dr/services/{id}/runs/{run}/steps/{step}/transition`
pub async fn transition_step(
    State(state): State<AppState>,
    identity: Identity,
    ApiPath((service_id, run_id, step)): ApiPath<(Uuid, Uuid, Uuid)>,
    IfMatch(version): IfMatch,
    ApiJson(input): ApiJson<TransitionInput>,
) -> ApiResult<Json<RunDto>> {
    let item = state
        .store
        .get_dr_item(service_id, ItemKind::Run, run_id)
        .await?;
    let mut run: Run = parse(&item)?;
    run.transition(
        step,
        input.state,
        input.note,
        identity.subject.as_deref(),
        Utc::now(),
    )?;
    let data = serde_json::to_value(&run).map_err(|e| ApiError::unprocessable(e.to_string()))?;
    let saved = state
        .store
        .replace_dr_item(service_id, ItemKind::Run, run_id, &data, Some(version))
        .await?;
    audit(
        &state,
        &identity,
        service_id,
        "step",
        "recovery run",
        Some(run_id),
    )
    .await;
    Ok(Json(run_dto(saved)?))
}

/// Body of close.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct CloseInput {
    lessons_learned: Option<String>,
}

/// `POST /dr/services/{id}/runs/{run}/close`
pub async fn close_run(
    State(state): State<AppState>,
    identity: Identity,
    ApiPath((service_id, run_id)): ApiPath<(Uuid, Uuid)>,
    IfMatch(version): IfMatch,
    ApiJson(input): ApiJson<CloseInput>,
) -> ApiResult<Json<RunDto>> {
    let item = state
        .store
        .get_dr_item(service_id, ItemKind::Run, run_id)
        .await?;
    let mut run: Run = parse(&item)?;
    run.close(input.lessons_learned, Utc::now())?;
    let data = serde_json::to_value(&run).map_err(|e| ApiError::unprocessable(e.to_string()))?;
    let saved = state
        .store
        .replace_dr_item(service_id, ItemKind::Run, run_id, &data, Some(version))
        .await?;
    audit(
        &state,
        &identity,
        service_id,
        "close",
        "recovery run",
        Some(run_id),
    )
    .await;
    Ok(Json(run_dto(saved)?))
}
