//! Disaster recovery (ADR 0032, docs/specification/10-disaster-recovery.md, openapi-dr.yaml).
//!
//! `/projects/{id}/dr/…`: the project (the IT service, ADR 0033) is in the path, so the tenant guard covers it, and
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
    self, ActionItemInput, DisruptionInput, DrError, ItemKind, Objectives, ProfileInput, Readiness,
    ReadinessInput, Run, RunbookInput, ServiceInput, StepState, TestInput,
};
use tm_domain::dr_plan::{self, PlanData};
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

// ---- the IT service (a project) -------------------------------------------------------------

/// `GET /projects/{id}/dr`: the project as an IT service; 404 when the project has no disaster recovery
/// plan (ADR 0044).
pub async fn get_service(
    State(state): State<AppState>,
    ApiPath(id): ApiPath<Uuid>,
) -> ApiResult<Json<ServiceDto>> {
    Ok(Json(state.store.get_dr_service(id).await?.into()))
}

/// `POST /projects/{id}/dr`: creates the disaster recovery plan of the project, at the defaults (version 1). 409 when
/// it already has one. A plan is never made by writing to it.
pub async fn create_plan(
    State(state): State<AppState>,
    identity: Identity,
    ApiPath(id): ApiPath<Uuid>,
) -> ApiResult<(StatusCode, Json<ServiceDto>)> {
    let s = state
        .store
        .create_dr_plan(id, identity.subject.as_deref())
        .await?;
    audit(
        &state,
        &identity,
        id,
        "create",
        "disaster recovery plan",
        Some(id),
    )
    .await;
    Ok((StatusCode::CREATED, Json(s.into())))
}

/// `DELETE /projects/{id}/dr`: deletes the plan with everything in it (elements, dependencies, runbooks, runs, plan
/// versions); the project stays. The audit trail keeps the entry.
pub async fn delete_plan(
    State(state): State<AppState>,
    identity: Identity,
    ApiPath(id): ApiPath<Uuid>,
) -> ApiResult<StatusCode> {
    state.store.delete_dr_plan(id).await?;
    audit(
        &state,
        &identity,
        id,
        "delete",
        "disaster recovery plan",
        Some(id),
    )
    .await;
    Ok(StatusCode::NO_CONTENT)
}

/// `PATCH /projects/{id}/dr`: the disaster recovery fields; name and description are the
/// project's. The objectives may not drop below an element's.
pub async fn update_service(
    State(state): State<AppState>,
    identity: Identity,
    ApiPath(id): ApiPath<Uuid>,
    IfMatch(version): IfMatch,
    ApiJson(mut profile): ApiJson<ProfileInput>,
) -> ApiResult<Json<ServiceDto>> {
    profile.validate()?;
    let objectives = Objectives {
        rto: profile.rto_minutes,
        rpo: profile.rpo_minutes,
    };
    for e in state
        .store
        .list_dr_items(id, ItemKind::Element, false)
        .await?
    {
        let element: dr::ElementInput = parse(&e)?;
        element
            .fits(objectives)
            .map_err(|m| ApiError::from(m).with_element(&element.name))?;
    }
    let s = state.store.update_dr_service(id, &profile, version).await?;
    audit(&state, &identity, id, "update", "IT service", Some(id)).await;
    Ok(Json(s.into()))
}

impl ApiError {
    fn with_element(mut self, name: &str) -> Self {
        self.detail = format!("element \"{name}\": {}", self.detail);
        self
    }
}

/// `GET /projects/{id}/dr/audit`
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

/// `GET /projects/{id}/dr/readiness`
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

/// `GET /projects/{id}/dr/{kind}`
pub async fn list_items(
    State(state): State<AppState>,
    ApiPath((service, kind)): ApiPath<(Uuid, String)>,
) -> ApiResult<Json<Vec<ItemDto>>> {
    let kind = kind_of(&kind)?;
    // A project without a plan has no disaster recovery to list (ADR 0044).
    state.store.get_dr_service(service).await?;
    let all = state.store.list_dr_items(service, kind, false).await?;
    Ok(Json(all.into_iter().map(Into::into).collect()))
}

/// `POST /projects/{id}/dr/{kind}`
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

/// `GET /projects/{id}/dr/{kind}/{item}`
pub async fn get_item(
    State(state): State<AppState>,
    ApiPath((service, kind, id)): ApiPath<(Uuid, String, Uuid)>,
) -> ApiResult<Json<ItemDto>> {
    let kind = kind_of(&kind)?;
    Ok(Json(
        state.store.get_dr_item(service, kind, id).await?.into(),
    ))
}

/// `PUT /projects/{id}/dr/{kind}/{item}`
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

/// `DELETE /projects/{id}/dr/{kind}/{item}`
pub async fn delete_item(
    State(state): State<AppState>,
    identity: Identity,
    ApiPath((service_id, kind, id)): ApiPath<(Uuid, String, Uuid)>,
) -> ApiResult<StatusCode> {
    let kind = kind_of(&kind)?;
    state.store.delete_dr_item(service_id, kind, id).await?;
    // The files of a test or an action item go with it.
    if matches!(kind, ItemKind::Test | ItemKind::ActionItem) {
        state.store.delete_dr_evidence_of(service_id, id).await?;
    }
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

/// `GET /projects/{id}/dr/runs`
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

/// `GET /projects/{id}/dr/runs/{run}`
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

/// `POST /projects/{id}/dr/runs`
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

/// `POST /projects/{id}/dr/runs/{run}/steps/{step}/transition`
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

/// `POST /projects/{id}/dr/runs/{run}/close`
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

// ---- analyses, handbook and plan versions -------------------------------------------------------------

fn typed<T: serde::de::DeserializeOwned>(items: Vec<DrItem>) -> Vec<(Uuid, T)> {
    items
        .into_iter()
        .filter_map(|i| match serde_json::from_value(i.data) {
            Ok(d) => Some((i.id, d)),
            Err(_) => {
                tracing::error!(item = %i.id, "a stored DR item no longer parses");
                None
            }
        })
        .collect()
}

/// An IT service with all its items, loaded once for an analysis.
struct Loaded {
    service: DrService,
    elements: Vec<(Uuid, dr::ElementInput)>,
    disruptions: Vec<(Uuid, DisruptionInput)>,
    runbooks: Vec<(Uuid, RunbookInput)>,
    tests: Vec<(Uuid, TestInput)>,
    actions: Vec<(Uuid, ActionItemInput)>,
    dependencies: Vec<(Uuid, dr::DependencyInput)>,
    impacts: Vec<(Uuid, dr::BusinessImpactInput)>,
    strategies: Vec<(Uuid, dr::StrategyInput)>,
    roles: Vec<(Uuid, dr::RoleInput)>,
    rules: Vec<(Uuid, dr::CommunicationRuleInput)>,
}

impl Loaded {
    async fn load(state: &AppState, id: Uuid) -> ApiResult<Self> {
        let service = state.store.get_dr_service(id).await?;
        let list = |k| state.store.list_dr_items(id, k, false);
        Ok(Self {
            elements: typed(list(ItemKind::Element).await?),
            disruptions: typed(list(ItemKind::Disruption).await?),
            runbooks: typed(list(ItemKind::Runbook).await?),
            tests: typed(list(ItemKind::Test).await?),
            actions: typed(list(ItemKind::ActionItem).await?),
            dependencies: typed(list(ItemKind::Dependency).await?),
            impacts: typed(list(ItemKind::BusinessImpact).await?),
            strategies: typed(list(ItemKind::Strategy).await?),
            roles: typed(list(ItemKind::Role).await?),
            rules: typed(list(ItemKind::CommunicationRule).await?),
            service,
        })
    }

    fn data(&self) -> PlanData<'_> {
        PlanData {
            service: &self.service.input,
            elements: &self.elements,
            disruptions: &self.disruptions,
            runbooks: &self.runbooks,
            tests: &self.tests,
            actions: &self.actions,
            dependencies: &self.dependencies,
            impacts: &self.impacts,
            strategies: &self.strategies,
            roles: &self.roles,
            rules: &self.rules,
            today: Utc::now().date_naive(),
        }
    }
}

/// `GET /projects/{id}/dr/dependency-analysis`
pub async fn dependency_analysis(
    State(state): State<AppState>,
    ApiPath(id): ApiPath<Uuid>,
) -> ApiResult<Json<dr_plan::DependencyAnalysis>> {
    let l = Loaded::load(&state, id).await?;
    Ok(Json(dr_plan::dependency_analysis(&l.data())))
}

/// `GET /projects/{id}/dr/strategy-check`
pub async fn strategy_check(
    State(state): State<AppState>,
    ApiPath(id): ApiPath<Uuid>,
) -> ApiResult<Json<Vec<dr_plan::StrategyCheck>>> {
    let l = Loaded::load(&state, id).await?;
    Ok(Json(dr_plan::strategy_checks(&l.data())))
}

/// `GET /projects/{id}/dr/compliance`
pub async fn compliance(
    State(state): State<AppState>,
    ApiPath(id): ApiPath<Uuid>,
) -> ApiResult<Json<Vec<dr_plan::Requirement>>> {
    let l = Loaded::load(&state, id).await?;
    Ok(Json(dr_plan::compliance(&l.data())))
}

/// `GET /projects/{id}/dr/disruption-suggestions`: catalog entries not yet in the service.
pub async fn disruption_suggestions(
    State(state): State<AppState>,
    ApiPath(id): ApiPath<Uuid>,
) -> ApiResult<Json<Vec<dr_plan::Template>>> {
    state.store.get_dr_service(id).await?;
    let existing = typed(
        state
            .store
            .list_dr_items(id, ItemKind::Disruption, false)
            .await?,
    );
    Ok(Json(dr_plan::suggestions(&existing)))
}

/// `GET /dr/catalog`: the disruption catalog; the same for every tenant.
pub async fn catalog() -> Json<&'static [dr_plan::Template]> {
    Json(dr_plan::CATALOG)
}

/// `GET /projects/{id}/dr/handbook`: the current draft as Markdown, for reading and printing.
pub async fn handbook(
    State(state): State<AppState>,
    ApiPath(id): ApiPath<Uuid>,
) -> ApiResult<([(axum::http::HeaderName, &'static str); 2], String)> {
    let l = Loaded::load(&state, id).await?;
    Ok((
        [
            (
                axum::http::header::CONTENT_TYPE,
                "text/markdown; charset=utf-8",
            ),
            (axum::http::header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
        ],
        dr_plan::handbook(&l.data()),
    ))
}

/// A frozen handbook as stored.
#[derive(Debug, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct PlanVersionData {
    version: u32,
    approved_at: DateTime<Utc>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    approved_by: Option<String>,
    readiness_score: u8,
    markdown: String,
}

/// An approved plan version; the Markdown is only in the single-version answer.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanVersionDto {
    id: Uuid,
    version: u32,
    approved_at: DateTime<Utc>,
    #[serde(skip_serializing_if = "Option::is_none")]
    approved_by: Option<String>,
    readiness_score: u8,
    #[serde(skip_serializing_if = "Option::is_none")]
    markdown: Option<String>,
}

fn version_dto(i: &DrItem, with_markdown: bool) -> ApiResult<PlanVersionDto> {
    let d: PlanVersionData = parse(i)?;
    Ok(PlanVersionDto {
        id: i.id,
        version: d.version,
        approved_at: d.approved_at,
        approved_by: d.approved_by,
        readiness_score: d.readiness_score,
        markdown: with_markdown.then_some(d.markdown),
    })
}

/// `GET /projects/{id}/dr/plan-versions`, newest first
pub async fn list_plan_versions(
    State(state): State<AppState>,
    ApiPath(id): ApiPath<Uuid>,
) -> ApiResult<Json<Vec<PlanVersionDto>>> {
    let mut all = state
        .store
        .list_dr_items(id, ItemKind::PlanVersion, true)
        .await?;
    all.sort_by_key(|i| std::cmp::Reverse(i.created_at));
    Ok(Json(
        all.iter()
            .map(|i| version_dto(i, false))
            .collect::<ApiResult<_>>()?,
    ))
}

/// `GET /projects/{id}/dr/plan-versions/{item}`
pub async fn get_plan_version(
    State(state): State<AppState>,
    ApiPath((service, id)): ApiPath<(Uuid, Uuid)>,
) -> ApiResult<Json<PlanVersionDto>> {
    let i = state
        .store
        .get_dr_item(service, ItemKind::PlanVersion, id)
        .await?;
    Ok(Json(version_dto(&i, true)?))
}

/// `POST /projects/{id}/dr/plan-versions`: approves the plan. The handbook is frozen as a new
/// version; the gate needs the objectives and an approved runbook (409 otherwise).
pub async fn approve_plan(
    State(state): State<AppState>,
    identity: Identity,
    ApiPath(id): ApiPath<Uuid>,
) -> ApiResult<(StatusCode, Json<PlanVersionDto>)> {
    let l = Loaded::load(&state, id).await?;
    let data = l.data();
    dr_plan::approval_gate(&data).map_err(|m| ApiError::new(StatusCode::CONFLICT, m))?;
    let previous = state
        .store
        .list_dr_items(id, ItemKind::PlanVersion, false)
        .await?;
    let next = previous
        .iter()
        .filter_map(|i| parse::<PlanVersionData>(i).ok())
        .map(|d| d.version)
        .max()
        .unwrap_or(0)
        + 1;
    let score = dr::readiness(&ReadinessInput {
        objectives: l.service.input.objectives(),
        disruptions: &l.disruptions,
        runbooks: &l.runbooks,
        tests: &l.tests,
        actions: &l.actions,
        today: data.today,
    })
    .score;
    let stored = PlanVersionData {
        version: next,
        approved_at: Utc::now(),
        approved_by: identity.subject.clone(),
        readiness_score: score,
        markdown: dr_plan::handbook(&data),
    };
    let value =
        serde_json::to_value(&stored).map_err(|e| ApiError::unprocessable(e.to_string()))?;
    let created = state
        .store
        .create_dr_item(id, ItemKind::PlanVersion, &value)
        .await?;
    audit(
        &state,
        &identity,
        id,
        "approve",
        "plan version",
        Some(created.id),
    )
    .await;
    Ok((StatusCode::CREATED, Json(version_dto(&created, true)?)))
}

// ---- AI assistant ---------------------------------------------------------------------------------

/// Body of an assistant request.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AssistantInput {
    /// The guide stage the owner is in.
    stage: String,
    /// What to propose; the stage's first kind when absent.
    kind: Option<String>,
    /// A preference from the owner.
    prompt: Option<String>,
    /// How many proposals, 1 to 10; 3 when absent.
    count: Option<u32>,
}

/// One draft. It is not stored: accepting it creates the item through the normal route.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DraftDto {
    kind: String,
    data: Value,
    #[serde(skip_serializing_if = "Option::is_none")]
    rationale: Option<String>,
}

/// The assistant's answer.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AssistantDto {
    model: String,
    prompt_version: &'static str,
    proposals: Vec<DraftDto>,
}

fn line(name: &str, extra: &str) -> String {
    if extra.is_empty() {
        name.to_owned()
    } else {
        format!("{name} ({extra})")
    }
}

/// `POST /projects/{id}/dr/assistant`: drafts for one stage of the guide, from the standards
/// knowledge and what the IT service holds. Nothing is stored (AGENTS.md rule 8).
pub async fn assistant(
    State(state): State<AppState>,
    identity: Identity,
    ApiPath(id): ApiPath<Uuid>,
    ApiJson(input): ApiJson<AssistantInput>,
) -> ApiResult<Json<AssistantDto>> {
    let allowed = tm_ai::dr::kinds_of_stage(&input.stage);
    if allowed.is_empty() {
        return Err(ApiError::unprocessable(
            "stage: the assistant has nothing to propose in this stage",
        ));
    }
    let kind = input.kind.as_deref().unwrap_or(allowed[0]);
    if !allowed.contains(&kind) {
        return Err(ApiError::unprocessable(format!(
            "kind: in this stage choose one of {}",
            allowed.join(", ")
        )));
    }
    if input
        .prompt
        .as_deref()
        .is_some_and(|p| p.chars().count() > 2000 || p.contains('\0'))
    {
        return Err(ApiError::unprocessable("prompt: at most 2000 characters"));
    }
    let count = input.count.unwrap_or(3);
    if !(1..=tm_ai::dr::MAX_COUNT).contains(&count) {
        return Err(ApiError::unprocessable(format!(
            "count: between 1 and {}",
            tm_ai::dr::MAX_COUNT
        )));
    }

    let l = Loaded::load(&state, id).await?;
    let context = tm_ai::dr::DrContextInput {
        service: Some(l.service.input.clone()),
        elements: l
            .elements
            .iter()
            .map(|(_, e)| {
                line(
                    &e.name,
                    &format!("RTO {:?}, RPO {:?}", e.rto_minutes, e.rpo_minutes),
                )
            })
            .collect(),
        disruptions: l
            .disruptions
            .iter()
            .map(|(_, d)| line(&d.name, &format!("{:?}, {:?}", d.category, d.decision)))
            .collect(),
        impacts: l
            .impacts
            .iter()
            .map(|(_, i)| {
                line(
                    &i.process_name,
                    &format!("{:?} after {:?}: {}", i.category, i.time_window, i.rating),
                )
            })
            .collect(),
        strategies: l
            .strategies
            .iter()
            .map(|(_, s)| line(&s.name, &format!("{:?}", s.strategy_type)))
            .collect(),
        runbooks: l
            .runbooks
            .iter()
            .map(|(_, r)| line(&r.name, &format!("{} steps", r.steps.len())))
            .collect(),
        roles: l.roles.iter().map(|(_, r)| r.role_name.clone()).collect(),
    };
    let req = tm_ai::dr::DrRequest {
        kind,
        stage: &input.stage,
        context: &context,
        prompt: input.prompt.as_deref(),
        count,
    };
    let (drafts, model) = state.ai.suggest_dr(&identity.tenant, id, &req).await?;
    audit(&state, &identity, id, "ai suggest", "assistant", None).await;
    Ok(Json(AssistantDto {
        model,
        prompt_version: tm_ai::dr::DR_PROMPT_VERSION,
        proposals: drafts
            .into_iter()
            .map(|d| DraftDto {
                kind: d.kind,
                data: d.data,
                rationale: d.rationale,
            })
            .collect(),
    }))
}
