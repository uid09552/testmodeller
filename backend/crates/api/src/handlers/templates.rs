//! Threat model templates and linked threat models (ADR 0058).
//!
//! A template holds the zones, components, flows and controls of a model, never its threats or ratings.
//! Templates belong to the tenant (storage filters by it); the threat model in a body is checked with
//! `require_tenant`. Instantiating creates by name; a taken name is `409` and nothing is created.

use std::collections::BTreeMap;

use axum::extract::State;
use axum::http::StatusCode;
use axum::Json;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use tm_domain::threat::{
    self as t, ArchComponentFields, ArchComponentType, ControlCategory, ControlFields,
    ControlStatus, ControlType, FlowRelationship, ZoneFields, ZoneKind,
};
use tm_storage::{NewArchitecture, NewComponent, NewFlow, Template};
use uuid::Uuid;

use crate::auth::Identity;
use crate::dto::check_len;
use crate::error::{ApiError, ApiResult};
use crate::extract::{ApiJson, ApiPath};
use crate::tenant_guard::require_tenant;
use crate::AppState;
use tm_storage::TenantScope;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ZoneT {
    name: String,
    kind: ZoneKind,
    trust_level: u8,
    description: Option<String>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ComponentT {
    name: String,
    #[serde(rename = "type")]
    component_type: ArchComponentType,
    description: Option<String>,
    technology: Option<String>,
    internet_facing: bool,
    zone: Option<String>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct FlowT {
    source: String,
    target: String,
    relationship: FlowRelationship,
    label: Option<String>,
    protocol: Option<String>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ControlT {
    name: String,
    description: Option<String>,
    #[serde(rename = "type")]
    control_type: ControlType,
    category: ControlCategory,
    acceptance_criteria: Option<String>,
    components: Vec<String>,
}
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct Payload {
    zones: Vec<ZoneT>,
    components: Vec<ComponentT>,
    flows: Vec<FlowT>,
    controls: Vec<ControlT>,
}

/// `ThreatModelTemplate`.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TemplateDto {
    pub id: Uuid,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    pub zones: usize,
    pub components: usize,
    pub flows: usize,
    pub controls: usize,
    pub created_at: DateTime<Utc>,
}

fn dto(t: Template) -> ApiResult<TemplateDto> {
    let p: Payload =
        serde_json::from_value(t.payload).map_err(|e| ApiError::unprocessable(e.to_string()))?;
    Ok(TemplateDto {
        id: t.id,
        name: t.name,
        description: t.description,
        zones: p.zones.len(),
        components: p.components.len(),
        flows: p.flows.len(),
        controls: p.controls.len(),
        created_at: t.created_at,
    })
}

/// `GET /threat-model-templates`
pub async fn list(
    State(state): State<AppState>,
    identity: Identity,
) -> ApiResult<Json<Vec<TemplateDto>>> {
    state
        .store
        .list_templates(&identity.tenant)
        .await?
        .into_iter()
        .map(dto)
        .collect::<ApiResult<Vec<_>>>()
        .map(Json)
}

/// `GET /threat-model-templates/{id}`
pub async fn get(
    State(state): State<AppState>,
    identity: Identity,
    ApiPath(id): ApiPath<Uuid>,
) -> ApiResult<Json<TemplateDto>> {
    Ok(Json(dto(state
        .store
        .get_template(&identity.tenant, id)
        .await?)?))
}

/// `DELETE /threat-model-templates/{id}`
pub async fn delete(
    State(state): State<AppState>,
    identity: Identity,
    ApiPath(id): ApiPath<Uuid>,
) -> ApiResult<StatusCode> {
    state.store.delete_template(&identity.tenant, id).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Body of `POST /threat-model-templates`: `TemplateInput`.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TemplateInput {
    pub name: String,
    #[serde(default)]
    pub description: Option<String>,
    /// The threat model to take the template from.
    pub threat_model_id: Uuid,
}

fn blank(s: &Option<String>) -> Option<String> {
    s.as_ref()
        .map(|v| v.trim().to_owned())
        .filter(|v| !v.is_empty())
}

/// `POST /threat-model-templates`: saves the architecture and the controls of a threat model.
pub async fn create(
    State(state): State<AppState>,
    identity: Identity,
    ApiJson(input): ApiJson<TemplateInput>,
) -> ApiResult<(StatusCode, Json<TemplateDto>)> {
    let name = input.name.trim();
    check_len("name", name, 1, 120)?;
    require_tenant(
        &state,
        &identity,
        TenantScope::ThreatModel,
        input.threat_model_id,
    )
    .await?;
    let agg = state.store.load_threat_model(input.threat_model_id).await?;
    let a = &agg.arch;
    let cname = |id: Uuid| {
        a.component(id)
            .map(|c| c.fields.name.clone())
            .unwrap_or_default()
    };
    let payload = Payload {
        zones: a
            .zones
            .iter()
            .map(|z| ZoneT {
                name: z.fields.name.clone(),
                kind: z.fields.kind,
                trust_level: z.fields.trust_level,
                description: z.fields.description.clone(),
            })
            .collect(),
        components: a
            .components
            .iter()
            // A link to another model means something only here, so it is not carried into a template.
            .filter(|c| c.fields.component_type != ArchComponentType::LinkedThreatModel)
            .map(|c| ComponentT {
                name: c.fields.name.clone(),
                component_type: c.fields.component_type,
                description: c.fields.description.clone(),
                technology: c.fields.technology.clone(),
                internet_facing: c.fields.internet_facing,
                zone: a.zone_of(c).map(|z| z.fields.name.clone()),
            })
            .collect(),
        flows: a
            .flows
            .iter()
            .map(|f| FlowT {
                source: cname(f.fields.source_id),
                target: cname(f.fields.target_id),
                relationship: f.fields.relationship,
                label: f.fields.label.clone(),
                protocol: f.fields.protocol.clone(),
            })
            .filter(|f| {
                a.components
                    .iter()
                    .filter(|c| c.fields.component_type != ArchComponentType::LinkedThreatModel)
                    .any(|c| c.fields.name == f.source)
                    && a.components
                        .iter()
                        .filter(|c| c.fields.component_type != ArchComponentType::LinkedThreatModel)
                        .any(|c| c.fields.name == f.target)
            })
            .collect(),
        controls: agg
            .controls
            .iter()
            .map(|c| ControlT {
                name: c.fields.name.clone(),
                description: c.fields.description.clone(),
                control_type: c.fields.control_type,
                category: c.fields.category,
                acceptance_criteria: c.fields.acceptance_criteria.clone(),
                components: c.fields.component_ids.iter().map(|id| cname(*id)).collect(),
            })
            .collect(),
    };
    let desc = blank(&input.description);
    if let Some(d) = &desc {
        check_len("description", d, 1, 1000)?;
    }
    let value =
        serde_json::to_value(&payload).map_err(|e| ApiError::unprocessable(e.to_string()))?;
    let id = state
        .store
        .create_template(
            &identity.tenant,
            name,
            desc.as_deref(),
            &value,
            identity.subject.as_deref(),
        )
        .await?;
    Ok((
        StatusCode::CREATED,
        Json(dto(state.store.get_template(&identity.tenant, id).await?)?),
    ))
}

/// `InstantiateResult`.
#[derive(Debug, Serialize)]
pub struct InstantiateDto {
    pub zones: usize,
    pub components: usize,
    pub flows: usize,
    pub controls: usize,
}

/// `POST /threat-models/{id}/templates/{templateId}/instantiate`
pub async fn instantiate(
    State(state): State<AppState>,
    identity: Identity,
    ApiPath((tm, template_id)): ApiPath<(Uuid, Uuid)>,
) -> ApiResult<Json<InstantiateDto>> {
    // The template id is not in a guarded collection, so it is looked up with the tenant.
    let tpl = state
        .store
        .get_template(&identity.tenant, template_id)
        .await?;
    let p: Payload =
        serde_json::from_value(tpl.payload).map_err(|e| ApiError::unprocessable(e.to_string()))?;
    let result = InstantiateDto {
        zones: p.zones.len(),
        components: p.components.len(),
        flows: p.flows.len(),
        controls: p.controls.len(),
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
                services: vec![],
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
            .map(|f| NewFlow {
                source: f.source,
                target: f.target,
                assets: vec![],
                fields: t::FlowFields {
                    source_id: Uuid::nil(),
                    target_id: Uuid::nil(),
                    relationship: f.relationship,
                    label: f.label,
                    protocol: f.protocol,
                    protocol_text: None,
                    port: None,
                    protocol_version: None,
                    target_service_id: None,
                    bidirectional: false,
                    authentication: "unknown".into(),
                    encrypted: t::TriState::Unknown,
                    asset_ids: vec![],
                    data_classification: None,
                    authorization_model: None,
                    entry_point: false,
                },
            })
            .collect(),
    };
    let controls = p
        .controls
        .into_iter()
        .map(|c| {
            (
                ControlFields {
                    name: c.name,
                    description: c.description,
                    control_type: c.control_type,
                    category: c.category,
                    status: ControlStatus::Planned,
                    owner: None,
                    acceptance_criteria: c.acceptance_criteria,
                    review_by: None,
                    component_ids: vec![],
                    threat_ids: vec![],
                },
                c.components,
            )
        })
        .collect();
    state.store.apply_template(tm, arch, controls).await?;
    Ok(Json(result))
}

/// `LinkedSummary`: what the model a component links looks like.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkedDto {
    pub component_id: Uuid,
    pub threat_model_id: Uuid,
    pub name: String,
    pub open_by_level: BTreeMap<String, usize>,
    /// The linked model changed after this component was last saved.
    pub changed_since_linked: bool,
}

/// `GET /threat-models/{id}/linked-summaries`
pub async fn linked(
    State(state): State<AppState>,
    identity: Identity,
    ApiPath(tm): ApiPath<Uuid>,
) -> ApiResult<Json<Vec<LinkedDto>>> {
    let mut out = Vec::new();
    for (component_id, other, changed) in state.store.linked_models(tm).await? {
        // The link was checked when it was saved; the tenant is checked again before anything of it is read.
        if state
            .store
            .tenant_of(TenantScope::ThreatModel, other)
            .await?
            != identity.tenant
        {
            continue;
        }
        let agg = state.store.load_threat_model(other).await?;
        let view = crate::threat_dto::View::new(&agg, Utc::now().date_naive());
        out.push(LinkedDto {
            component_id,
            threat_model_id: other,
            name: agg.model.fields.name.clone(),
            open_by_level: view.summary().open_by_level,
            changed_since_linked: changed,
        });
    }
    Ok(Json(out))
}

/// Another threat model in the body is checked against the caller's tenant before anything is stored.
async fn check_link(
    state: &AppState,
    identity: &Identity,
    input: &crate::threat_dto::ArchComponentInput,
) -> ApiResult<()> {
    if let Some(other) = input.linked_threat_model_id {
        require_tenant(state, identity, TenantScope::ThreatModel, other).await?;
    }
    Ok(())
}

/// `POST /threat-models/{id}/components`, with the link checked.
pub async fn component_create(
    State(state): State<AppState>,
    identity: Identity,
    path: ApiPath<Uuid>,
    ApiJson(input): ApiJson<crate::threat_dto::ArchComponentInput>,
) -> ApiResult<(StatusCode, Json<crate::threat_dto::ArchComponentDto>)> {
    check_link(&state, &identity, &input).await?;
    super::threat_model::components::create(State(state), path, ApiJson(input)).await
}

/// `PUT /threat-models/{id}/components/{item}`, with the link checked.
pub async fn component_replace(
    State(state): State<AppState>,
    identity: Identity,
    path: ApiPath<(Uuid, Uuid)>,
    if_match: crate::extract::IfMatch,
    ApiJson(input): ApiJson<crate::threat_dto::ArchComponentInput>,
) -> ApiResult<Json<crate::threat_dto::ArchComponentDto>> {
    check_link(&state, &identity, &input).await?;
    super::threat_model::components::replace(State(state), path, if_match, ApiJson(input)).await
}
