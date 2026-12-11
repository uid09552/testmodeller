//! Test cases, assignments, generation and coverage.

use std::collections::HashSet;

use axum::extract::State;
use axum::http::StatusCode;
use axum::Json;
use chrono::Utc;
use serde::Deserialize;
use tm_domain::{
    Assignment, AssignmentTarget, Audit, CoverageCriterion, Origin, TestCase, TestCaseStatus,
};
use tm_generation::{CoverageReport, GenerationError, GenerationOptions};
use tm_storage::{
    NewAssignment, TenantScope, TenantTestFilter, TenantTestSort, TestCaseFilter, TestField,
    TraceFilter, TraceGap,
};
use uuid::Uuid;

use crate::auth::Identity;
use crate::dto::*;
use crate::error::{ApiError, ApiResult, FieldError};
use crate::extract::{ApiJson, ApiPath, ApiQuery, IfMatch, Paging};
use crate::tenant_guard::require_tenant;
use crate::AppState;

/// Query of `GET /features/{featureId}/test-cases`.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TestCaseQuery {
    limit: Option<i64>,
    cursor: Option<String>,
    model_id: Option<Uuid>,
    status: Option<TestCaseStatus>,
    origin: Option<Origin>,
    #[serde(default)]
    unassigned: bool,
}

/// `GET /features/{featureId}/test-cases`
pub async fn list_test_cases(
    State(state): State<AppState>,
    ApiPath(id): ApiPath<Uuid>,
    ApiQuery(q): ApiQuery<TestCaseQuery>,
) -> ApiResult<Json<PageDto<TestCaseDto>>> {
    let paging = Paging::new(q.limit, q.cursor).to_request()?;
    let filter = TestCaseFilter {
        model_id: q.model_id,
        status: q.status,
        origin: q.origin,
        unassigned: q.unassigned,
    };
    let page = state.store.list_test_cases(id, filter, paging).await?;
    Ok(Json(PageDto::from_page(page)))
}

/// Tenant-checks every threat a test case body names (ADR 0005, 0016): the
/// guard sees only path ids. Storage then requires the same project.
async fn require_threats(state: &AppState, identity: &Identity, threats: &[Uuid]) -> ApiResult<()> {
    for t in threats {
        require_tenant(state, identity, TenantScope::Threat, *t).await?;
    }
    Ok(())
}

/// `POST /features/{featureId}/test-cases`
pub async fn create_test_case(
    State(state): State<AppState>,
    identity: Identity,
    ApiPath(id): ApiPath<Uuid>,
    ApiJson(mut input): ApiJson<TestCaseInput>,
) -> ApiResult<(StatusCode, Json<TestCaseDto>)> {
    let threats = input.threat_ids.take().unwrap_or_default();
    require_threats(&state, &identity, &threats).await?;
    let (data, assignments) = input.into_parts()?;
    let tc = state
        .store
        .create_test_case(
            id,
            &data,
            Origin::Manual,
            &assignments.unwrap_or_default(),
            &threats,
        )
        .await?;
    Ok((StatusCode::CREATED, Json((&tc).into())))
}

/// `GET /test-cases/{testCaseId}`
pub async fn get_test_case(
    State(state): State<AppState>,
    ApiPath(id): ApiPath<Uuid>,
) -> ApiResult<Json<TestCaseDto>> {
    Ok(Json((&state.store.get_test_case(id).await?).into()))
}

/// `PUT /test-cases/{testCaseId}` — replaces fields and steps; assignments only if given.
pub async fn replace_test_case(
    State(state): State<AppState>,
    identity: Identity,
    ApiPath(id): ApiPath<Uuid>,
    IfMatch(version): IfMatch,
    ApiJson(mut input): ApiJson<TestCaseInput>,
) -> ApiResult<Json<TestCaseDto>> {
    let threats = input.threat_ids.take();
    if let Some(list) = &threats {
        require_threats(&state, &identity, list).await?;
    }
    let (data, assignments) = input.into_parts()?;
    let tc = state
        .store
        .replace_test_case(
            id,
            version,
            &data,
            assignments.as_deref(),
            threats.as_deref(),
        )
        .await?;
    Ok(Json((&tc).into()))
}

/// `DELETE /test-cases/{testCaseId}`
pub async fn delete_test_case(
    State(state): State<AppState>,
    ApiPath(id): ApiPath<Uuid>,
) -> ApiResult<StatusCode> {
    state.store.delete_test_case(id).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// `POST /trash/{id}/restore`: undoes `DELETE /test-cases/{id}` within 15 minutes (ADR 0074). The tenant is checked by
/// storage against the tenant that deleted it; another tenant's id is `404`.
pub async fn restore_deleted_test_case(
    State(state): State<AppState>,
    identity: Identity,
    ApiPath(id): ApiPath<Uuid>,
) -> ApiResult<Json<TestCaseDto>> {
    let tc = state.store.restore_test_case(&identity.tenant, id).await?;
    Ok(Json((&tc).into()))
}

/// Answer of `POST /test-cases/{testCaseId}/expand`.
#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExpandResult {
    pub created: Vec<TestCaseDto>,
    /// Rows whose test case already exists in the feature (same name), so expanding twice adds nothing.
    pub skipped: usize,
}

/// `POST /test-cases/{testCaseId}/expand` (ADR 0076): one concrete test case per row of the data table, in row order,
/// in the same feature, with the same assignments, threat links, tags and priority. The test case with the table stays.
pub async fn expand_test_case(
    State(state): State<AppState>,
    ApiPath(id): ApiPath<Uuid>,
) -> ApiResult<Json<ExpandResult>> {
    let source = state.store.get_test_case(id).await?;
    let expanded = source.data.expand();
    if expanded.is_empty() {
        return Err(ApiError::unprocessable(
            "this test case has no valid data table to expand",
        ));
    }
    let assignments: Vec<NewAssignment> = source
        .assignments
        .iter()
        .map(|a| NewAssignment {
            model_id: a.model_id,
            target: a.target,
            step_order: a.step_order,
        })
        .collect();
    let mut created = Vec::new();
    let mut skipped = 0;
    for data in &expanded {
        if state
            .store
            .test_case_name_exists(source.feature_id, &data.name)
            .await?
        {
            skipped += 1;
            continue;
        }
        let tc = state
            .store
            .create_test_case(
                source.feature_id,
                data,
                Origin::Manual,
                &assignments,
                &source.threat_ids,
            )
            .await?;
        created.push((&tc).into());
    }
    Ok(Json(ExpandResult { created, skipped }))
}

/// `POST /test-cases/{testCaseId}/move`
pub async fn move_test_case(
    State(state): State<AppState>,
    identity: Identity,
    ApiPath(id): ApiPath<Uuid>,
    ApiJson(body): ApiJson<MoveTestCase>,
) -> ApiResult<Json<TestCaseDto>> {
    require_tenant(&state, &identity, TenantScope::Feature, body.feature_id).await?;
    let tc = state.store.move_test_case(id, body.feature_id).await?;
    Ok(Json((&tc).into()))
}

/// `GET /test-cases/{testCaseId}/assignments`
pub async fn list_assignments(
    State(state): State<AppState>,
    ApiPath(id): ApiPath<Uuid>,
) -> ApiResult<Json<Vec<AssignmentDto>>> {
    let list = state.store.list_assignments(id).await?;
    Ok(Json(list.iter().map(Into::into).collect()))
}

/// `PUT /test-cases/{testCaseId}/assignments`
pub async fn replace_assignments(
    State(state): State<AppState>,
    ApiPath(id): ApiPath<Uuid>,
    ApiJson(input): ApiJson<Vec<AssignmentInput>>,
) -> ApiResult<Json<Vec<AssignmentDto>>> {
    let list = state
        .store
        .replace_assignments(id, &AssignmentInput::into_list(input)?)
        .await?;
    Ok(Json(list.iter().map(Into::into).collect()))
}

fn to_dtos(cases: &[TestCase]) -> Json<Vec<TestCaseDto>> {
    Json(cases.iter().map(Into::into).collect())
}

/// `GET /states/{stateId}/test-cases`
pub async fn state_test_cases(
    State(state): State<AppState>,
    ApiPath(id): ApiPath<Uuid>,
) -> ApiResult<Json<Vec<TestCaseDto>>> {
    let cases = state
        .store
        .test_cases_for_target(AssignmentTarget::State(id))
        .await?;
    Ok(to_dtos(&cases))
}

/// `GET /transitions/{transitionId}/test-cases`
pub async fn transition_test_cases(
    State(state): State<AppState>,
    ApiPath(id): ApiPath<Uuid>,
) -> ApiResult<Json<Vec<TestCaseDto>>> {
    let cases = state
        .store
        .test_cases_for_target(AssignmentTarget::Transition(id))
        .await?;
    Ok(to_dtos(&cases))
}

/// Query of `GET /test-cases`, `/test-cases/facets` and `/test-cases/groups` (ADR 0069, 0070). Lists are
/// comma-separated.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TenantTestQuery {
    limit: Option<i64>,
    offset: Option<i64>,
    project_id: Option<String>,
    component_id: Option<String>,
    feature_id: Option<String>,
    model_id: Option<Uuid>,
    status: Option<String>,
    origin: Option<String>,
    category: Option<String>,
    polarity: Option<String>,
    links: Option<String>,
    q: Option<String>,
    sort: Option<String>,
    /// `/facets`: the column; `/groups`: the grouping.
    field: Option<String>,
    by: Option<String>,
}

fn list(raw: &Option<String>) -> Vec<String> {
    raw.iter()
        .flat_map(|c| c.split(','))
        .map(|c| c.trim().to_lowercase())
        .filter(|c| !c.is_empty())
        .collect()
}

fn ids(name: &str, raw: &Option<String>) -> ApiResult<Vec<Uuid>> {
    raw.iter()
        .flat_map(|c| c.split(','))
        .map(str::trim)
        .filter(|c| !c.is_empty())
        .map(|c| {
            c.parse()
                .map_err(|_| ApiError::bad_request(format!("{name} must be ids, comma-separated")))
        })
        .collect()
}

fn one_of(name: &str, values: Vec<String>, allowed: &[&str]) -> ApiResult<Vec<String>> {
    match values.iter().find(|v| !allowed.contains(&v.as_str())) {
        Some(bad) => Err(ApiError::bad_request(format!(
            "{name} has an unknown value {bad}; use {}",
            allowed.join(", ")
        ))),
        None => Ok(values),
    }
}

/// Reads the filters of a query and checks every id against the tenant (AGENTS.md rule 10).
async fn tenant_filter(
    state: &AppState,
    identity: &Identity,
    q: &TenantTestQuery,
) -> ApiResult<TenantTestFilter> {
    let projects = ids("projectId", &q.project_id)?;
    let components = ids("componentId", &q.component_id)?;
    let features = ids("featureId", &q.feature_id)?;
    for (scope, list) in [
        (TenantScope::Project, &projects),
        (TenantScope::Component, &components),
        (TenantScope::Feature, &features),
    ] {
        for id in list {
            require_tenant(state, identity, scope, *id).await?;
        }
    }
    if let Some(id) = q.model_id {
        require_tenant(state, identity, TenantScope::Model, id).await?;
    }
    Ok(TenantTestFilter {
        project_ids: projects,
        component_ids: components,
        feature_ids: features,
        model_id: q.model_id,
        statuses: one_of(
            "status",
            list(&q.status),
            &["draft", "approved", "deprecated"],
        )?,
        origins: one_of("origin", list(&q.origin), &["manual", "generated", "ai"])?,
        categories: one_of(
            "category",
            list(&q.category),
            &["unit", "integration", "feature"],
        )?,
        polarities: one_of("polarity", list(&q.polarity), &["positive", "negative"])?,
        links: one_of(
            "links",
            list(&q.links).into_iter().filter(|l| l != "all").collect(),
            &[
                "azure-devops",
                "other-link",
                "none",
                "implemented",
                "unimplemented",
                "backlog",
            ],
        )?,
        q: q.q.clone().filter(|t| !t.trim().is_empty()),
    })
}

fn field_of(name: &str, raw: &Option<String>) -> ApiResult<TestField> {
    Ok(match raw.as_deref() {
        Some("project") => TestField::Project,
        Some("component") => TestField::Component,
        Some("feature") => TestField::Feature,
        Some("status") => TestField::Status,
        Some("origin") => TestField::Origin,
        Some("category") => TestField::Category,
        Some("polarity") => TestField::Polarity,
        Some("links") => TestField::Links,
        _ => {
            return Err(ApiError::bad_request(format!(
                "{name} must be project, component, feature, status, origin, category, polarity or links"
            )))
        }
    })
}

/// `GET /test-cases`: the tenant's test cases, filtered, sorted and paged with random access.
pub async fn list_tenant_test_cases(
    State(state): State<AppState>,
    identity: Identity,
    ApiQuery(q): ApiQuery<TenantTestQuery>,
) -> ApiResult<Json<TestCaseRowPage>> {
    let filter = tenant_filter(&state, &identity, &q).await?;
    let limit = q.limit.unwrap_or(100);
    if !(1..=200).contains(&limit) {
        return Err(ApiError::bad_request("limit must be between 1 and 200"));
    }
    let offset = q.offset.unwrap_or(0);
    if offset < 0 {
        return Err(ApiError::bad_request("offset must not be negative"));
    }
    let spec = q.sort.as_deref().unwrap_or("number:asc");
    let (field, dir) = spec.split_once(':').unwrap_or((spec, "asc"));
    let sort = match field {
        "number" => TenantTestSort::Number,
        "name" => TenantTestSort::Name,
        "status" => TenantTestSort::Status,
        "updated" => TenantTestSort::Updated,
        "origin" => TenantTestSort::Origin,
        "type" => TenantTestSort::Type,
        "category" => TenantTestSort::Category,
        _ => {
            return Err(ApiError::bad_request(
                "sort must be number, name, status, updated, origin, type or category",
            ))
        }
    };
    let descending = match dir {
        "asc" => false,
        "desc" => true,
        _ => return Err(ApiError::bad_request("sort direction must be asc or desc")),
    };
    let page = state
        .store
        .list_tenant_test_cases(&identity.tenant, &filter, sort, descending, offset, limit)
        .await?;
    Ok(Json(TestCaseRowPage {
        items: page.items.iter().map(Into::into).collect(),
        total: page.total,
    }))
}

fn value_dtos(values: Vec<tm_storage::TestValueCount>) -> Vec<TestValueDto> {
    values
        .into_iter()
        .map(|v| TestValueDto {
            key: v.key,
            label: v.label,
            count: v.count,
        })
        .collect()
}

/// `GET /test-cases/facets?field=`: the values of one column with their counts, under the filters of the
/// other columns (an Excel-style filter list).
pub async fn test_case_facets(
    State(state): State<AppState>,
    identity: Identity,
    ApiQuery(q): ApiQuery<TenantTestQuery>,
) -> ApiResult<Json<TestFacetDto>> {
    let field = field_of("field", &q.field)?;
    let filter = tenant_filter(&state, &identity, &q).await?;
    let values = state
        .store
        .count_tenant_test_cases_by(&identity.tenant, &filter, field, true)
        .await?;
    Ok(Json(TestFacetDto {
        field: q.field.unwrap_or_default(),
        total: values.iter().map(|v| v.count).sum(),
        values: value_dtos(values),
    }))
}

/// `GET /test-cases/groups?by=`: the groups of the matching test cases with their counts.
pub async fn test_case_groups(
    State(state): State<AppState>,
    identity: Identity,
    ApiQuery(q): ApiQuery<TenantTestQuery>,
) -> ApiResult<Json<TestGroupsDto>> {
    let field = field_of("by", &q.by)?;
    let filter = tenant_filter(&state, &identity, &q).await?;
    let groups = state
        .store
        .count_tenant_test_cases_by(&identity.tenant, &filter, field, false)
        .await?;
    Ok(Json(TestGroupsDto {
        by: q.by.unwrap_or_default(),
        total: groups.iter().map(|v| v.count).sum(),
        groups: value_dtos(groups),
    }))
}

/// Query of `GET /models/{modelId}/test-cases`.
#[derive(Debug, Deserialize)]
pub struct ModelTestQuery {
    limit: Option<i64>,
    cursor: Option<String>,
}

/// `GET /models/{modelId}/test-cases`
pub async fn model_test_cases(
    State(state): State<AppState>,
    ApiPath(id): ApiPath<Uuid>,
    ApiQuery(q): ApiQuery<ModelTestQuery>,
) -> ApiResult<Json<PageDto<TestCaseDto>>> {
    let paging = Paging::new(q.limit, q.cursor).to_request()?;
    let page = state.store.list_model_test_cases(id, paging).await?;
    Ok(Json(PageDto::from_page(page)))
}

/// `PUT /states/{stateId}/test-cases/{testCaseId}`
pub async fn assign_state(
    State(state): State<AppState>,
    ApiPath((target, tc)): ApiPath<(Uuid, Uuid)>,
) -> ApiResult<StatusCode> {
    state
        .store
        .assign(tc, AssignmentTarget::State(target))
        .await?;
    Ok(StatusCode::NO_CONTENT)
}

/// `DELETE /states/{stateId}/test-cases/{testCaseId}`
pub async fn unassign_state(
    State(state): State<AppState>,
    ApiPath((target, tc)): ApiPath<(Uuid, Uuid)>,
) -> ApiResult<StatusCode> {
    state
        .store
        .unassign(tc, AssignmentTarget::State(target))
        .await?;
    Ok(StatusCode::NO_CONTENT)
}

/// `PUT /transitions/{transitionId}/test-cases/{testCaseId}`
pub async fn assign_transition(
    State(state): State<AppState>,
    ApiPath((target, tc)): ApiPath<(Uuid, Uuid)>,
) -> ApiResult<StatusCode> {
    state
        .store
        .assign(tc, AssignmentTarget::Transition(target))
        .await?;
    Ok(StatusCode::NO_CONTENT)
}

/// `DELETE /transitions/{transitionId}/test-cases/{testCaseId}`
pub async fn unassign_transition(
    State(state): State<AppState>,
    ApiPath((target, tc)): ApiPath<(Uuid, Uuid)>,
) -> ApiResult<StatusCode> {
    state
        .store
        .unassign(tc, AssignmentTarget::Transition(target))
        .await?;
    Ok(StatusCode::NO_CONTENT)
}

/// `POST /models/{modelId}/generate` (FR-020, FR-021)
pub async fn generate(
    State(state): State<AppState>,
    identity: Identity,
    ApiPath(id): ApiPath<Uuid>,
    ApiJson(req): ApiJson<GenerationRequest>,
) -> ApiResult<Json<GenerationResultDto>> {
    let model = state.store.get_model(id).await?;
    let seed = req
        .seed
        .unwrap_or_else(|| (Uuid::new_v4().as_u64_pair().0 >> 1) as i64);
    let max_path_length = match req.max_path_length {
        Some(n) if n < 1 => return Err(ApiError::bad_request("maxPathLength must be >= 1")),
        Some(n) => Some(usize::try_from(n).unwrap_or(usize::MAX)),
        None => None,
    };
    let stop_after_tests = match req.stop_after_tests {
        Some(n) if !(1..=1000).contains(&n) => {
            return Err(ApiError::bad_request(
                "stopAfterTests must be between 1 and 1000",
            ))
        }
        Some(n) => Some(n as usize),
        None => None,
    };
    let stop_at_coverage = match req.stop_at_coverage {
        Some(n) if !(1..=100).contains(&n) => {
            return Err(ApiError::bad_request(
                "stopAtCoverage must be between 1 and 100",
            ))
        }
        Some(n) => Some(n as u8),
        None => None,
    };
    // With `compose`, the models of the feature that are linked through shared states are merged
    // into one graph (ADR 0030). They are the model's own feature's models, so no id from the
    // request is involved and the tenant of this model decides.
    let mut owners: Option<std::collections::HashMap<Uuid, Uuid>> = None;
    let graph = if req.compose {
        let mut siblings = Vec::new();
        for summary in state.store.list_models(model.summary.feature_id).await? {
            if summary.audit.id != id {
                siblings.push((
                    summary.audit.id,
                    state.store.get_model_graph(summary.audit.id).await?,
                ));
            }
        }
        let parts: Vec<tm_generation::Part<'_>> = siblings
            .iter()
            .map(|(mid, g)| tm_generation::Part { id: *mid, graph: g })
            .collect();
        let primary = tm_generation::Part {
            id,
            graph: &model.graph,
        };
        let composed = tm_generation::compose(&primary, &parts)
            .map_err(|e| ApiError::unprocessable(format!("compose: {e}")))?;
        owners = Some(composed.owner);
        composed.graph
    } else {
        model.graph.clone()
    };
    // The target is named in the body, so the guard cannot see it (AGENTS.md rule 10). Whether
    // it is a state or a transition of this model is decided by generation.
    if let Some(target) = req.target_id {
        let in_model = graph.states.iter().any(|s| s.id == target);
        let scope = if in_model {
            TenantScope::State
        } else {
            TenantScope::Transition
        };
        require_tenant(&state, &identity, scope, target).await?;
    }
    let data = match req.data.as_deref() {
        None | Some("none") => tm_generation::DataStrategy::None,
        Some("boundary") => tm_generation::DataStrategy::Boundary,
        Some("pairwise") => tm_generation::DataStrategy::Pairwise,
        Some(_) => {
            return Err(ApiError::bad_request(
                "data must be none, boundary or pairwise",
            ))
        }
    };
    let max_data_rows = match req.max_data_rows {
        Some(n) if !(1..=1000).contains(&n) => {
            return Err(ApiError::bad_request(
                "maxDataRows must be between 1 and 1000",
            ))
        }
        Some(n) => n as usize,
        None => tm_generation::DEFAULT_DATA_ROWS,
    };
    let options = GenerationOptions {
        criterion: req.criterion,
        seed: seed as u64,
        max_path_length,
        target: req.target_id,
        stop_after_tests,
        stop_at_coverage,
        data,
        max_data_rows,
    };
    let graph_for_run = graph.clone();
    let output =
        tokio::task::spawn_blocking(move || tm_generation::generate(&graph_for_run, options))
            .await
            .map_err(|_| ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "generation aborted"))?
            .map_err(|e| match e {
                GenerationError::InvalidModel(issues) => ApiError::unprocessable(
                    "model has validation errors; fix them before generating",
                )
                .with_errors(
                    issues
                        .iter()
                        .filter(|i| i.severity == tm_domain::Severity::Error)
                        .map(|i| FieldError {
                            field: i.code.into(),
                            message: i.message.clone(),
                        })
                        .collect(),
                ),
                GenerationError::MissingMaxPathLength
                | GenerationError::MissingTarget
                | GenerationError::NoPartitions
                | GenerationError::UnknownTarget => ApiError::unprocessable(e.to_string()),
            })?;

    let cases: Vec<(tm_domain::TestCaseData, Vec<NewAssignment>)> = output
        .paths
        .iter()
        .enumerate()
        .map(|(i, path)| {
            let (mut data, targets) = tm_generation::path_to_test_case(
                &graph,
                &model.summary.name,
                req.criterion,
                i,
                path,
            );
            if owners.is_some() {
                // Transitions of several models: the stale-test check skips it (ADR 0030).
                data.tags.push("composed".to_owned());
            }
            let assignments = targets
                .into_iter()
                .map(|(target, step_order)| {
                    let element = match target {
                        AssignmentTarget::State(s) => s,
                        AssignmentTarget::Transition(t) => t,
                    };
                    NewAssignment {
                        // Each element is assigned in the model it belongs to.
                        model_id: owners
                            .as_ref()
                            .and_then(|o| o.get(&element))
                            .copied()
                            .unwrap_or(id),
                        target,
                        step_order,
                    }
                })
                .collect();
            (data, assignments)
        })
        .collect();

    let test_cases: Vec<TestCaseDto> = if req.save {
        state
            .store
            .save_generated(id, &cases)
            .await?
            .iter()
            .map(Into::into)
            .collect::<Vec<TestCaseDto>>()
    } else {
        let now = Utc::now();
        cases
            .into_iter()
            .map(|(data, assignments)| {
                let tc_id = Uuid::new_v4();
                let tc = TestCase {
                    audit: Audit {
                        id: tc_id,
                        version: 1,
                        created_at: now,
                        updated_at: now,
                    },
                    feature_id: model.summary.feature_id,
                    data,
                    origin: Origin::Generated,
                    generated_from_model_id: Some(id),
                    threat_ids: Vec::new(),
                    assignments: assignments
                        .into_iter()
                        .map(|a| Assignment {
                            test_case_id: tc_id,
                            model_id: a.model_id,
                            target: a.target,
                            step_order: a.step_order,
                        })
                        .collect(),
                    last_result: None,
                };
                (&tc).into()
            })
            .collect()
    };

    if req.save && !test_cases.is_empty() {
        if let Ok(project) = state
            .store
            .feature_project_id(model.summary.feature_id)
            .await
        {
            crate::webhooks::queue(
                &state,
                project,
                "testCases.generated",
                serde_json::json!({ "modelId": id, "criterion": req.criterion.as_str(), "count": test_cases.len() }),
            )
            .await;
        }
    }

    Ok(Json(GenerationResultDto {
        seed,
        test_cases,
        coverage: (&output.coverage).into(),
        skipped_paths: output
            .skipped
            .into_iter()
            .map(|s| SkippedPathDto {
                transition_ids: s.transition_ids,
                reason: s.reason,
            })
            .collect(),
    }))
}

async fn coverage_of(
    state: &AppState,
    graphs: Vec<(Uuid, tm_domain::ModelGraph)>,
) -> ApiResult<CoverageDto> {
    let ids: Vec<Uuid> = graphs.iter().map(|(id, _)| *id).collect();
    let (states, transitions): (HashSet<Uuid>, HashSet<Uuid>) =
        state.store.covered_elements(&ids).await?;
    let (passing_states, passing_transitions) = state.store.passing_elements(&ids).await?;
    let mut total = CoverageReport::default();
    let (mut ps, mut pt) = (0, 0);
    for (_, graph) in &graphs {
        total.merge(CoverageReport::compute(graph, &states, &transitions));
        ps += graph
            .states
            .iter()
            .filter(|s| passing_states.contains(&s.id))
            .count();
        pt += graph
            .transitions
            .iter()
            .filter(|t| passing_transitions.contains(&t.id))
            .count();
    }
    let mut dto: CoverageDto = (&total).into();
    dto.states.passing = Some(ps);
    dto.transitions.passing = Some(pt);
    Ok(dto)
}

/// `POST /models/{modelId}/simulate`: one step on the graph in the body; nothing is stored.
pub async fn simulate(
    ApiPath(_id): ApiPath<Uuid>,
    ApiJson(req): ApiJson<SimulationRequest>,
) -> ApiResult<Json<SimulationStepDto>> {
    let input = req.graph;
    let graph = ModelInput::graph(input.variables, input.states, input.transitions)?;
    let env = req
        .env
        .as_ref()
        .map(|e| env_from_json(&graph.variables, e))
        .transpose()?;
    let step =
        tm_generation::simulate(&graph, req.state_id, env, req.take).map_err(|e| match e {
            tm_generation::SimError::InvalidModel(issues) => {
                ApiError::unprocessable("the model has validation errors; fix them to simulate")
                    .with_errors(issues.iter().map(issue_error).collect())
            }
            other => ApiError::unprocessable(other.to_string()),
        })?;
    Ok(Json(SimulationStepDto {
        state_id: step.state_id,
        env: step
            .env
            .iter()
            .map(|(k, v)| (k.clone(), value_to_json(v)))
            .collect(),
        r#final: step.is_final,
        transitions: step
            .transitions
            .into_iter()
            .map(|t| SimTransitionDto {
                transition_id: t.transition_id,
                enabled: t.enabled,
                reason: t.reason,
            })
            .collect(),
    }))
}

/// `GET /models/{modelId}/stale-tests`: generated test cases whose path no longer fits
/// the model. Read-only. See docs/specification/04-test-generation.md#stale-tests.
pub async fn stale_tests(
    State(state): State<AppState>,
    ApiPath(id): ApiPath<Uuid>,
) -> ApiResult<Json<Vec<StaleTestDto>>> {
    let graph = state.store.get_model_graph(id).await?;
    let cases = state.store.generated_test_cases(id).await?;
    let stale = cases
        .iter()
        .filter_map(|tc| {
            let assigned: Vec<_> = tc
                .assignments
                .iter()
                .filter(|a| a.model_id == id)
                .map(|a| (a.target, a.step_order))
                .collect();
            // A composed test case walks several models; one model cannot check it (ADR 0030).
            if tc.data.tags.iter().any(|t| t == "composed") {
                return None;
            }
            // A sneak-path test ends with an event the model refuses (ADR 0022): that last
            // step has no transition, so only the steps before it are checked.
            let sneak = tc
                .data
                .tags
                .iter()
                .any(|t| t == CoverageCriterion::SneakPath.as_str());
            let steps = tc.data.steps.len() - usize::from(sneak && !tc.data.steps.is_empty());
            let reasons = tm_generation::check_path(&graph, steps, &assigned);
            (!reasons.is_empty()).then(|| StaleTestDto {
                test_case_id: tc.audit.id,
                reasons: reasons.iter().map(Into::into).collect(),
            })
        })
        .collect();
    Ok(Json(stale))
}

/// `GET /models/{modelId}/coverage` (FR-022)
pub async fn model_coverage(
    State(state): State<AppState>,
    ApiPath(id): ApiPath<Uuid>,
) -> ApiResult<Json<CoverageDto>> {
    let graph = state.store.get_model_graph(id).await?;
    Ok(Json(coverage_of(&state, vec![(id, graph)]).await?))
}

/// `GET /features/{featureId}/coverage`
pub async fn feature_coverage(
    State(state): State<AppState>,
    ApiPath(id): ApiPath<Uuid>,
) -> ApiResult<Json<CoverageDto>> {
    let graphs = state.store.feature_graphs(id).await?;
    Ok(Json(coverage_of(&state, graphs).await?))
}

/// `GET /components/{componentId}/coverage`
pub async fn component_coverage(
    State(state): State<AppState>,
    ApiPath(id): ApiPath<Uuid>,
) -> ApiResult<Json<CoverageDto>> {
    let graphs = state.store.component_graphs(id).await?;
    Ok(Json(coverage_of(&state, graphs).await?))
}

/// Query of `GET /projects/{projectId}/traceability`.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceabilityQuery {
    component_id: Option<Uuid>,
    feature_id: Option<Uuid>,
    gap: Option<GapParam>,
}

/// Wire form of the `gap` query parameter.
#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "kebab-case")]
enum GapParam {
    Untraced,
    Unimplemented,
    NoElements,
}

/// `GET /projects/{projectId}/traceability` (FR-026, FR-027)
pub async fn traceability(
    State(state): State<AppState>,
    ApiPath(id): ApiPath<Uuid>,
    ApiQuery(q): ApiQuery<TraceabilityQuery>,
) -> ApiResult<Json<TraceabilityDto>> {
    let filter = TraceFilter {
        component_id: q.component_id,
        feature_id: q.feature_id,
        gap: q.gap.map(|g| match g {
            GapParam::Untraced => TraceGap::Untraced,
            GapParam::Unimplemented => TraceGap::Unimplemented,
            GapParam::NoElements => TraceGap::NoElements,
        }),
    };
    let trace = state.store.traceability(id, filter).await?;
    Ok(Json((&trace).into()))
}
