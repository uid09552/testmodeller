//! Use cases of a threat model and their misuse view (ADR 0053).
//!
//! Everything sits under `/threat-models/{id}`, which the tenant guard checks. The component, flow and asset
//! ids in a body are checked by storage against that threat model (`404`). "Derive" only returns drafts.

use axum::extract::State;
use axum::http::StatusCode;
use axum::Json;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use tm_domain::threat::usecase::{self, Step, MAX_STEPS};
use tm_storage::UseCase;
use uuid::Uuid;

use crate::auth::Identity;
use crate::dto::check_len;
use crate::error::{ApiError, ApiResult};
use crate::extract::{ApiJson, ApiPath};
use crate::AppState;

/// `UseCase`.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UseCaseDto {
    pub id: Uuid,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub actor: Option<String>,
    pub steps: Vec<Step>,
    pub asset_ids: Vec<Uuid>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

impl From<UseCase> for UseCaseDto {
    fn from(u: UseCase) -> Self {
        Self {
            id: u.id,
            name: u.name,
            actor: u.actor,
            steps: u.steps,
            asset_ids: u.asset_ids,
            created_at: u.created_at,
            updated_at: u.updated_at,
        }
    }
}

/// Body of `POST` and `PUT`: `UseCaseInput`.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UseCaseInput {
    pub name: String,
    #[serde(default)]
    pub actor: Option<String>,
    pub steps: Vec<Step>,
    #[serde(default)]
    pub asset_ids: Vec<Uuid>,
}

struct Clean {
    name: String,
    actor: Option<String>,
    steps: Vec<Step>,
    assets: Vec<Uuid>,
}

fn clean(input: UseCaseInput) -> Result<Clean, ApiError> {
    let name = input.name.trim().to_owned();
    check_len("name", &name, 1, 200)?;
    let actor = input
        .actor
        .map(|a| a.trim().to_owned())
        .filter(|a| !a.is_empty());
    if let Some(a) = &actor {
        check_len("actor", a, 1, 120)?;
    }
    if input.steps.is_empty() || input.steps.len() > MAX_STEPS {
        return Err(ApiError::unprocessable(format!(
            "a use case has 1 to {MAX_STEPS} steps"
        )));
    }
    if input.asset_ids.len() > 50 {
        return Err(ApiError::unprocessable("at most 50 assets"));
    }
    let mut steps = Vec::new();
    for s in input.steps {
        let text = s.text.trim().to_owned();
        check_len("steps.text", &text, 1, 500)?;
        steps.push(Step { text, ..s });
    }
    let mut assets = input.asset_ids;
    assets.sort();
    assets.dedup();
    Ok(Clean {
        name,
        actor,
        steps,
        assets,
    })
}

/// `GET /threat-models/{id}/use-cases`
pub async fn list(
    State(state): State<AppState>,
    ApiPath(tm): ApiPath<Uuid>,
) -> ApiResult<Json<Vec<UseCaseDto>>> {
    Ok(Json(
        state
            .store
            .list_use_cases(tm)
            .await?
            .into_iter()
            .map(Into::into)
            .collect(),
    ))
}

/// `POST /threat-models/{id}/use-cases`
pub async fn create(
    State(state): State<AppState>,
    identity: Identity,
    ApiPath(tm): ApiPath<Uuid>,
    ApiJson(input): ApiJson<UseCaseInput>,
) -> ApiResult<(StatusCode, Json<UseCaseDto>)> {
    let c = clean(input)?;
    let id = state
        .store
        .create_use_case(
            tm,
            &c.name,
            c.actor.as_deref(),
            &c.steps,
            &c.assets,
            identity.subject.as_deref(),
        )
        .await?;
    Ok((
        StatusCode::CREATED,
        Json(state.store.get_use_case(tm, id).await?.into()),
    ))
}

/// `GET /threat-models/{id}/use-cases/{item}`
pub async fn get(
    State(state): State<AppState>,
    ApiPath((tm, item)): ApiPath<(Uuid, Uuid)>,
) -> ApiResult<Json<UseCaseDto>> {
    Ok(Json(state.store.get_use_case(tm, item).await?.into()))
}

/// `PUT /threat-models/{id}/use-cases/{item}`
pub async fn update(
    State(state): State<AppState>,
    ApiPath((tm, item)): ApiPath<(Uuid, Uuid)>,
    ApiJson(input): ApiJson<UseCaseInput>,
) -> ApiResult<Json<UseCaseDto>> {
    let c = clean(input)?;
    state
        .store
        .update_use_case(tm, item, &c.name, c.actor.as_deref(), &c.steps, &c.assets)
        .await?;
    Ok(Json(state.store.get_use_case(tm, item).await?.into()))
}

/// `DELETE /threat-models/{id}/use-cases/{item}`
pub async fn delete(
    State(state): State<AppState>,
    ApiPath((tm, item)): ApiPath<(Uuid, Uuid)>,
) -> ApiResult<StatusCode> {
    state.store.delete_use_case(tm, item).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// A step of the misuse view.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MisuseStepDto {
    pub index: usize,
    pub text: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub component_id: Option<Uuid>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub flow_id: Option<Uuid>,
    /// Threats that target the step's component or flow.
    pub threat_ids: Vec<Uuid>,
}

/// `UseCaseMisuse`.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MisuseDto {
    pub use_case_id: Uuid,
    pub steps: Vec<MisuseStepDto>,
    /// Distinct data flows the steps use.
    pub flow_ids: Vec<Uuid>,
    /// Distinct threats on any step.
    pub threat_ids: Vec<Uuid>,
    /// Steps that name a component or flow but have no threat yet.
    pub unreviewed: Vec<usize>,
}

/// `GET /threat-models/{id}/use-cases/{item}/misuse`
pub async fn misuse(
    State(state): State<AppState>,
    ApiPath((tm, item)): ApiPath<(Uuid, Uuid)>,
) -> ApiResult<Json<MisuseDto>> {
    let uc = state.store.get_use_case(tm, item).await?;
    let agg = state.store.load_threat_model(tm).await?;
    let m = usecase::misuse(&uc.steps, &agg.threats);
    let unreviewed = m
        .steps
        .iter()
        .filter(|s| {
            let st = &uc.steps[s.index];
            (st.component_id.is_some() || st.flow_id.is_some()) && s.threat_ids.is_empty()
        })
        .map(|s| s.index)
        .collect();
    let steps = m
        .steps
        .into_iter()
        .map(|s| {
            let st = &uc.steps[s.index];
            MisuseStepDto {
                index: s.index,
                text: st.text.clone(),
                component_id: st.component_id,
                flow_id: st.flow_id,
                threat_ids: s.threat_ids,
            }
        })
        .collect();
    Ok(Json(MisuseDto {
        use_case_id: uc.id,
        steps,
        flow_ids: m.flow_ids,
        threat_ids: m.threat_ids,
        unreviewed,
    }))
}

/// `UseCaseDraft`: a use case that is not saved.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DraftDto {
    pub name: String,
    pub steps: Vec<Step>,
}

/// `POST /threat-models/{id}/use-cases/derive`: drafts from the feature scenarios of the project.
/// Nothing is saved; the person reviews a draft and posts it.
pub async fn derive(
    State(state): State<AppState>,
    ApiPath(tm): ApiPath<Uuid>,
) -> ApiResult<Json<Vec<DraftDto>>> {
    let existing: Vec<String> = state
        .store
        .list_use_cases(tm)
        .await?
        .into_iter()
        .map(|u| u.name)
        .collect();
    Ok(Json(
        state
            .store
            .scenario_features(tm)
            .await?
            .into_iter()
            .filter(|f| !existing.contains(&f.name))
            .map(|f| DraftDto {
                name: f.name.chars().take(200).collect(),
                steps: usecase::steps_of_scenario(&f.scenario),
            })
            .filter(|d| !d.steps.is_empty())
            .collect(),
    ))
}
