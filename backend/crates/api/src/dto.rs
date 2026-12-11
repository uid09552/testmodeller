//! Wire types matching docs/specification/openapi.yaml, with explicit mapping to domain types.

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use tm_domain as d;
use uuid::Uuid;

use crate::error::{ApiError, FieldError};

// ---------- validation helpers ----------

/// Checks string length in characters.
pub fn check_len(field: &str, value: &str, min: usize, max: usize) -> Result<(), ApiError> {
    let n = value.chars().count();
    if n < min || n > max {
        return Err(
            ApiError::bad_request(format!("invalid {field}")).with_errors(vec![FieldError {
                field: field.into(),
                message: format!("length must be between {min} and {max}"),
            }]),
        );
    }
    Ok(())
}

/// Normalises tags (ADR 0046): trims, drops empty and duplicate tags, checks the limits.
pub fn clean_tags(tags: Vec<String>) -> Result<Vec<String>, ApiError> {
    d::tags::normalize_tags(tags).map_err(|e| {
        ApiError::bad_request("invalid tags").with_errors(vec![FieldError {
            field: "tags".into(),
            message: e.to_string(),
        }])
    })
}

/// [`clean_tags`] for an optional list: absent stays absent (keeps the stored tags).
pub fn clean_tags_opt(tags: Option<Vec<String>>) -> Result<Option<Vec<String>>, ApiError> {
    tags.map(clean_tags).transpose()
}

/// Validates an optional link; a blank value means no link. Errors name `field` (FR-025).
pub fn check_link(field: &str, value: Option<String>) -> Result<Option<String>, ApiError> {
    let Some(raw) = value.filter(|v| !v.trim().is_empty()) else {
        return Ok(None);
    };
    d::links::validate_link(&raw).map(Some).map_err(|e| {
        ApiError::bad_request(format!("invalid {field}")).with_errors(vec![FieldError {
            field: field.into(),
            message: e.to_string(),
        }])
    })
}

// ---------- common ----------

/// Audit fields.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AuditDto {
    pub id: Uuid,
    pub version: i32,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

impl From<&d::Audit> for AuditDto {
    fn from(a: &d::Audit) -> Self {
        Self {
            id: a.id,
            version: a.version,
            created_at: a.created_at,
            updated_at: a.updated_at,
        }
    }
}

/// Paginated list.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PageDto<T> {
    pub items: Vec<T>,
    pub next_cursor: Option<String>,
}

impl<T> PageDto<T> {
    /// Maps a storage page.
    pub fn from_page<U>(page: tm_storage::Page<U>) -> Self
    where
        T: for<'a> From<&'a U>,
    {
        Self {
            items: page.items.iter().map(T::from).collect(),
            next_cursor: page.next_cursor,
        }
    }
}

/// Liveness response.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Health {
    pub status: String,
    pub version: String,
}

// ---------- projects / components / features ----------

/// Project or component input.
#[derive(Debug, Clone, Deserialize)]
pub struct NamedInput {
    pub name: String,
    pub description: Option<String>,
    /// Tags (ADR 0046); absent keeps the stored tags.
    #[serde(default)]
    pub tags: Option<Vec<String>>,
}

impl NamedInput {
    /// Validates and converts.
    pub fn into_fields(self) -> Result<tm_storage::NamedFields, ApiError> {
        check_len("name", &self.name, 1, 200)?;
        Ok(tm_storage::NamedFields {
            name: self.name,
            description: self.description,
            tags: clean_tags_opt(self.tags)?,
        })
    }
}

/// Project.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProjectDto {
    #[serde(flatten)]
    pub audit: AuditDto,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(default)]
    pub tags: Vec<String>,
}

impl From<&d::Project> for ProjectDto {
    fn from(p: &d::Project) -> Self {
        Self {
            audit: (&p.audit).into(),
            name: p.name.clone(),
            description: p.description.clone(),
            tags: p.tags.clone(),
        }
    }
}

/// Component.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ComponentDto {
    #[serde(flatten)]
    pub audit: AuditDto,
    pub project_id: Uuid,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(default)]
    pub tags: Vec<String>,
}

impl From<&d::Component> for ComponentDto {
    fn from(c: &d::Component) -> Self {
        Self {
            audit: (&c.audit).into(),
            project_id: c.project_id,
            name: c.name.clone(),
            description: c.description.clone(),
            tags: c.tags.clone(),
        }
    }
}

/// Feature input.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FeatureInput {
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scenario_description: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tags: Option<Vec<String>>,
}

impl FeatureInput {
    /// Validates and converts.
    pub fn into_fields(self) -> Result<tm_storage::FeatureFields, ApiError> {
        check_len("name", &self.name, 1, 200)?;
        Ok(tm_storage::FeatureFields {
            name: self.name,
            description: self.description,
            scenario_description: self.scenario_description,
            tags: clean_tags_opt(self.tags)?,
        })
    }
}

/// Feature.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FeatureDto {
    #[serde(flatten)]
    pub audit: AuditDto,
    pub component_id: Uuid,
    #[serde(flatten)]
    pub input: FeatureInput,
}

impl From<&d::Feature> for FeatureDto {
    fn from(f: &d::Feature) -> Self {
        Self {
            audit: (&f.audit).into(),
            component_id: f.component_id,
            input: FeatureInput {
                name: f.name.clone(),
                description: f.description.clone(),
                scenario_description: f.scenario_description.clone(),
                tags: Some(f.tags.clone()),
            },
        }
    }
}

/// Body of `POST /features/{id}/move`.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MoveFeature {
    pub component_id: Uuid,
}

/// Body of `POST /test-cases/{id}/move`.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MoveTestCase {
    pub feature_id: Uuid,
}

// ---------- models ----------

/// Model metadata input.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct ModelMetaInput {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub status: Option<d::ModelStatus>,
    /// Tags (ADR 0046); absent keeps the stored tags.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tags: Option<Vec<String>>,
}

impl ModelMetaInput {
    /// Validates and converts.
    pub fn into_meta(self) -> Result<tm_storage::ModelMeta, ApiError> {
        if let Some(n) = &self.name {
            check_len("name", n, 1, 200)?;
        }
        Ok(tm_storage::ModelMeta {
            name: self.name,
            description: self.description,
            status: self.status,
            tags: clean_tags_opt(self.tags)?,
            layout: None,
        })
    }
}

/// Canvas position.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
pub struct PositionDto {
    pub x: f64,
    pub y: f64,
}

/// Trims, drops empty and duplicate tags, and checks the limits (ADR 0021).
fn clean_requirements(tags: Vec<String>) -> Result<Vec<String>, ApiError> {
    let mut out: Vec<String> = Vec::with_capacity(tags.len());
    for t in tags {
        let t = t.trim().to_owned();
        if t.is_empty() || out.contains(&t) {
            continue;
        }
        if t.chars().count() > d::graph::MAX_REQUIREMENT_LEN {
            return Err(ApiError::bad_request(format!(
                "a requirement must have at most {} characters",
                d::graph::MAX_REQUIREMENT_LEN
            )));
        }
        out.push(t);
    }
    if out.len() > d::graph::MAX_REQUIREMENTS {
        return Err(ApiError::bad_request(format!(
            "at most {} requirements per element",
            d::graph::MAX_REQUIREMENTS
        )));
    }
    Ok(out)
}

/// State input.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StateInput {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<Uuid>,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    pub kind: d::StateKind,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub position: Option<PositionDto>,
    /// Requirements covered: backlog URLs or short keys (at most 50).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub requirements: Vec<String>,
    /// Shared state key: links this state to same-key states of other models of the feature when
    /// models are composed (ADR 0030).
    #[serde(
        default,
        rename = "sharedState",
        skip_serializing_if = "Option::is_none"
    )]
    pub shared_state: Option<String>,
}

impl StateInput {
    /// Validates and converts, assigning a new id if absent.
    pub fn into_state(self) -> Result<d::State, ApiError> {
        check_len("name", &self.name, 1, 500)?;
        let requirements = clean_requirements(self.requirements)?;
        Ok(d::State {
            id: self.id.unwrap_or_else(Uuid::new_v4),
            name: self.name,
            description: self.description,
            kind: self.kind,
            position: self.position.map(|p| d::Position { x: p.x, y: p.y }),
            requirements,
            shared_state: self
                .shared_state
                .map(|k| k.trim().to_owned())
                .filter(|k| !k.is_empty()),
        })
    }
}

impl From<&d::State> for StateInput {
    fn from(s: &d::State) -> Self {
        Self {
            id: Some(s.id),
            name: s.name.clone(),
            description: s.description.clone(),
            kind: s.kind,
            position: s.position.map(|p| PositionDto { x: p.x, y: p.y }),
            requirements: s.requirements.clone(),
            shared_state: s.shared_state.clone(),
        }
    }
}

/// State.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StateDto {
    #[serde(flatten)]
    pub input: StateInput,
    pub model_id: Uuid,
    pub test_case_count: i64,
}

impl From<&tm_storage::StateRecord> for StateDto {
    fn from(r: &tm_storage::StateRecord) -> Self {
        Self {
            input: (&r.state).into(),
            model_id: r.model_id,
            test_case_count: r.test_case_count,
        }
    }
}

/// Transition input.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TransitionInput {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<Uuid>,
    pub from: Uuid,
    pub to: Uuid,
    pub event: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub guard: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub action: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub expected: Option<String>,
    /// Relative likelihood in a random walk (0..=1000, default 1).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub weight: Option<u32>,
    /// Requirements covered: backlog URLs or short keys (at most 50).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub requirements: Vec<String>,
}

impl TransitionInput {
    /// Validates and converts, assigning a new id if absent.
    pub fn into_transition(self) -> Result<d::Transition, ApiError> {
        check_len("event", &self.event, 1, 500)?;
        if self
            .weight
            .is_some_and(|w| w > tm_domain::graph::MAX_WEIGHT)
        {
            return Err(ApiError::bad_request(format!(
                "weight must be between 0 and {}",
                tm_domain::graph::MAX_WEIGHT
            )));
        }
        let requirements = clean_requirements(self.requirements)?;
        Ok(d::Transition {
            id: self.id.unwrap_or_else(Uuid::new_v4),
            from: self.from,
            to: self.to,
            event: self.event,
            guard: self.guard,
            action: self.action,
            expected: self.expected,
            weight: self.weight,
            requirements,
        })
    }
}

impl From<&d::Transition> for TransitionInput {
    fn from(t: &d::Transition) -> Self {
        Self {
            id: Some(t.id),
            from: t.from,
            to: t.to,
            event: t.event.clone(),
            guard: t.guard.clone(),
            action: t.action.clone(),
            expected: t.expected.clone(),
            weight: t.weight,
            requirements: t.requirements.clone(),
        }
    }
}

/// Transition.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TransitionDto {
    #[serde(flatten)]
    pub input: TransitionInput,
    pub model_id: Uuid,
    pub test_case_count: i64,
}

impl From<&tm_storage::TransitionRecord> for TransitionDto {
    fn from(r: &tm_storage::TransitionRecord) -> Self {
        Self {
            input: (&r.transition).into(),
            model_id: r.model_id,
            test_case_count: r.test_case_count,
        }
    }
}

/// Model variable.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct VariableDto {
    pub name: String,
    #[serde(rename = "type")]
    pub var_type: d::VariableType,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub initial: Option<serde_json::Value>,
    /// Equivalence partitions of the variable's input domain (ADR 0026).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub partitions: Vec<d::graph::Partition>,
}

impl From<&d::Variable> for VariableDto {
    fn from(v: &d::Variable) -> Self {
        Self {
            name: v.name.clone(),
            var_type: v.var_type,
            initial: v.initial.clone(),
            partitions: v.partitions.clone(),
        }
    }
}

impl From<VariableDto> for d::Variable {
    fn from(v: VariableDto) -> Self {
        Self {
            name: v.name,
            var_type: v.var_type,
            initial: v.initial,
            partitions: v.partitions,
        }
    }
}

/// Present-but-null and absent must differ: `Some(None)` is an explicit `null`.
fn present<'de, D: serde::Deserializer<'de>>(
    d: D,
) -> Result<Option<Option<serde_json::Value>>, D::Error> {
    Option::<serde_json::Value>::deserialize(d).map(Some)
}

/// Checks an incoming layout; errors name the `layout` field (ADR 0010).
pub fn check_layout(layout: &serde_json::Value) -> Result<(), ApiError> {
    d::layout::check_layout(layout).map_err(|e| {
        ApiError::bad_request("invalid layout").with_errors(vec![FieldError {
            field: "layout".into(),
            message: e.to_string(),
        }])
    })
}

/// Full model input (create / atomic save).
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct ModelInput {
    #[serde(flatten)]
    pub meta: ModelMetaInput,
    #[serde(default)]
    pub variables: Vec<VariableDto>,
    #[serde(default)]
    pub states: Vec<StateInput>,
    #[serde(default)]
    pub transitions: Vec<TransitionInput>,
    /// Absent keeps the stored layout; `null` clears it.
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub layout: Option<Option<serde_json::Value>>,
}

impl ModelInput {
    /// Validates and converts to `(name, meta, graph)`. Rejects structurally broken graphs (422).
    pub fn into_parts(self) -> Result<(String, tm_storage::ModelMeta, d::ModelGraph), ApiError> {
        if let Some(Some(layout)) = &self.layout {
            check_layout(layout)?;
        }
        let layout = self.layout;
        let graph = Self::graph(self.variables, self.states, self.transitions)?;
        let structural = d::validation::structural_issues(&graph);
        if !structural.is_empty() {
            return Err(ApiError::unprocessable("model graph is inconsistent")
                .with_errors(structural.iter().map(issue_error).collect()));
        }
        let mut meta = self.meta.into_meta()?;
        meta.layout = layout;
        let name = meta
            .name
            .clone()
            .ok_or_else(|| ApiError::bad_request("name is required"))?;
        Ok((name, meta, graph))
    }

    /// Converts the graph part without structural checks (used by validate).
    pub fn graph(
        variables: Vec<VariableDto>,
        states: Vec<StateInput>,
        transitions: Vec<TransitionInput>,
    ) -> Result<d::ModelGraph, ApiError> {
        Ok(d::ModelGraph {
            variables: variables.into_iter().map(Into::into).collect(),
            states: states
                .into_iter()
                .map(StateInput::into_state)
                .collect::<Result<_, _>>()?,
            transitions: transitions
                .into_iter()
                .map(TransitionInput::into_transition)
                .collect::<Result<_, _>>()?,
        })
    }

    /// Wire form of a model graph with metadata.
    pub fn from_graph(name: &str, description: Option<&str>, graph: &d::ModelGraph) -> Self {
        Self {
            meta: ModelMetaInput {
                name: Some(name.to_owned()),
                description: description.map(str::to_owned),
                status: None,
                tags: None,
            },
            variables: graph.variables.iter().map(Into::into).collect(),
            states: graph.states.iter().map(Into::into).collect(),
            transitions: graph.transitions.iter().map(Into::into).collect(),
            layout: None,
        }
    }
}

/// A validation issue as a field error.
pub fn issue_error(i: &d::ValidationIssue) -> FieldError {
    let field = i
        .transition_id
        .map(|t| format!("transitions[{t}]"))
        .or_else(|| i.state_id.map(|s| format!("states[{s}]")))
        .unwrap_or_else(|| i.code.to_owned());
    FieldError {
        field,
        message: format!("{}: {}", i.code, i.message),
    }
}

/// Model summary.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelSummaryDto {
    #[serde(flatten)]
    pub audit: AuditDto,
    pub feature_id: Uuid,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    pub status: d::ModelStatus,
    #[serde(default)]
    pub tags: Vec<String>,
    pub state_count: i64,
    pub transition_count: i64,
    pub test_case_count: i64,
}

impl From<&d::ModelSummary> for ModelSummaryDto {
    fn from(m: &d::ModelSummary) -> Self {
        Self {
            audit: (&m.audit).into(),
            feature_id: m.feature_id,
            name: m.name.clone(),
            description: m.description.clone(),
            status: m.status,
            tags: m.tags.clone(),
            state_count: m.state_count,
            transition_count: m.transition_count,
            test_case_count: m.test_case_count,
        }
    }
}

/// Full model.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModelDto {
    #[serde(flatten)]
    pub summary: ModelSummaryDto,
    pub variables: Vec<VariableDto>,
    pub states: Vec<StateDto>,
    pub transitions: Vec<TransitionDto>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub layout: Option<serde_json::Value>,
}

impl From<&d::Model> for ModelDto {
    fn from(m: &d::Model) -> Self {
        let id = m.summary.audit.id;
        Self {
            summary: (&m.summary).into(),
            variables: m.graph.variables.iter().map(Into::into).collect(),
            states: m
                .graph
                .states
                .iter()
                .map(|s| StateDto {
                    input: s.into(),
                    model_id: id,
                    test_case_count: m.state_test_case_counts.get(&s.id).copied().unwrap_or(0),
                })
                .collect(),
            transitions: m
                .graph
                .transitions
                .iter()
                .map(|t| TransitionDto {
                    input: t.into(),
                    model_id: id,
                    test_case_count: m
                        .transition_test_case_counts
                        .get(&t.id)
                        .copied()
                        .unwrap_or(0),
                })
                .collect(),
            layout: m.layout.clone(),
        }
    }
}

/// Body of `POST /components/{id}/duplicate` and `POST /features/{id}/duplicate`.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DuplicateItem {
    pub name: Option<String>,
}

/// Body of `POST /models/{id}/duplicate`.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DuplicateModel {
    pub name: Option<String>,
    pub feature_id: Option<Uuid>,
}

/// Version history entry.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelVersionDto {
    pub version: i32,
    pub created_at: DateTime<Utc>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub summary: Option<String>,
}

impl From<&d::ModelVersion> for ModelVersionDto {
    fn from(v: &d::ModelVersion) -> Self {
        Self {
            version: v.version,
            created_at: v.created_at,
            summary: v.summary.clone(),
        }
    }
}

/// Validation issue.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ValidationIssueDto {
    pub severity: String,
    pub code: String,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub state_id: Option<Uuid>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub transition_id: Option<Uuid>,
}

impl From<&d::ValidationIssue> for ValidationIssueDto {
    fn from(i: &d::ValidationIssue) -> Self {
        Self {
            severity: i.severity.as_str().into(),
            code: i.code.into(),
            message: i.message.clone(),
            state_id: i.state_id,
            transition_id: i.transition_id,
        }
    }
}

// ---------- test cases & assignments ----------

/// Test step input.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TestStepInput {
    pub action: String,
    pub expected: String,
    /// Variable values when the step starts; set on generated test cases.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub data: Option<std::collections::BTreeMap<String, serde_json::Value>>,
}

/// Test step.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TestStepDto {
    pub order: i32,
    pub action: String,
    pub expected: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub data: Option<std::collections::BTreeMap<String, serde_json::Value>>,
}

/// Assignment input.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssignmentInput {
    pub model_id: Uuid,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub state_id: Option<Uuid>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub transition_id: Option<Uuid>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub step_order: Option<i32>,
}

impl AssignmentInput {
    /// Validates exactly-one-target and converts (422 otherwise).
    pub fn into_new(self) -> Result<tm_storage::NewAssignment, ApiError> {
        let target = match (self.state_id, self.transition_id) {
            (Some(s), None) => d::AssignmentTarget::State(s),
            (None, Some(t)) => d::AssignmentTarget::Transition(t),
            _ => {
                return Err(ApiError::unprocessable(
                    "an assignment needs exactly one of stateId or transitionId",
                ))
            }
        };
        Ok(tm_storage::NewAssignment {
            model_id: self.model_id,
            target,
            step_order: self.step_order,
        })
    }

    /// Converts a list.
    pub fn into_list(list: Vec<Self>) -> Result<Vec<tm_storage::NewAssignment>, ApiError> {
        list.into_iter().map(Self::into_new).collect()
    }
}

/// Assignment.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssignmentDto {
    #[serde(flatten)]
    pub input: AssignmentInput,
    pub test_case_id: Uuid,
}

impl From<&d::Assignment> for AssignmentDto {
    fn from(a: &d::Assignment) -> Self {
        let (state_id, transition_id) = match a.target {
            d::AssignmentTarget::State(s) => (Some(s), None),
            d::AssignmentTarget::Transition(t) => (None, Some(t)),
        };
        Self {
            input: AssignmentInput {
                model_id: a.model_id,
                state_id,
                transition_id,
                step_order: a.step_order,
            },
            test_case_id: a.test_case_id,
        }
    }
}

/// Test case input.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TestCaseInput {
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub preconditions: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub priority: Option<d::Priority>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub status: Option<d::TestCaseStatus>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tags: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub implementation_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub backlog_url: Option<String>,
    pub steps: Vec<TestStepInput>,
    /// Values for the steps' `<column>` placeholders; expanded into one test per row (ADR 0076). Absent clears it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub data_table: Option<d::DataTable>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub assignments: Option<Vec<AssignmentInput>>,
    /// Threats covered (ADR 0016); `None` keeps the current links.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub threat_ids: Option<Vec<Uuid>>,
}

impl TestCaseInput {
    /// Validates and converts to data plus optional assignments.
    pub fn into_parts(
        self,
    ) -> Result<(d::TestCaseData, Option<Vec<tm_storage::NewAssignment>>), ApiError> {
        check_len("name", &self.name, 1, 300)?;
        let implementation_url = check_link("implementationUrl", self.implementation_url)?;
        let backlog_url = check_link("backlogUrl", self.backlog_url)?;
        if let Some(t) = &self.data_table {
            t.validate().map_err(ApiError::unprocessable)?;
        }
        let assignments = self
            .assignments
            .map(AssignmentInput::into_list)
            .transpose()?;
        Ok((
            d::TestCaseData {
                name: self.name,
                description: self.description,
                preconditions: self.preconditions,
                priority: self.priority,
                status: self.status.unwrap_or(d::TestCaseStatus::Draft),
                tags: clean_tags(self.tags.unwrap_or_default())?,
                steps: self
                    .steps
                    .into_iter()
                    .enumerate()
                    .map(|(i, s)| d::TestStep {
                        order: i as i32 + 1,
                        action: s.action,
                        expected: s.expected,
                        data: s.data,
                    })
                    .collect(),
                implementation_url,
                backlog_url,
                data_table: self.data_table,
            },
            assignments,
        ))
    }

    /// Wire form of test case data.
    pub fn from_data(data: &d::TestCaseData) -> Self {
        Self {
            name: data.name.clone(),
            description: data.description.clone(),
            preconditions: data.preconditions.clone(),
            priority: data.priority,
            status: Some(data.status),
            tags: Some(data.tags.clone()),
            implementation_url: data.implementation_url.clone(),
            backlog_url: data.backlog_url.clone(),
            steps: data
                .steps
                .iter()
                .map(|s| TestStepInput {
                    action: s.action.clone(),
                    expected: s.expected.clone(),
                    data: s.data.clone(),
                })
                .collect(),
            data_table: data.data_table.clone(),
            assignments: None,
            threat_ids: None,
        }
    }
}

/// Test case.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TestCaseDto {
    #[serde(flatten)]
    pub audit: AuditDto,
    pub feature_id: Uuid,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub preconditions: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub priority: Option<d::Priority>,
    pub status: d::TestCaseStatus,
    #[serde(default)]
    pub tags: Vec<String>,
    pub origin: d::Origin,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub generated_from_model_id: Option<Uuid>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub implementation_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub backlog_url: Option<String>,
    pub steps: Vec<TestStepDto>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub data_table: Option<d::DataTable>,
    pub assignments: Vec<AssignmentDto>,
    /// Read-only; ignored on import.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_result: Option<TestResultDto>,
    /// Threats this test case covers (ADR 0016); ignored on import.
    #[serde(default)]
    pub threat_ids: Vec<Uuid>,
}

impl From<&d::TestCase> for TestCaseDto {
    fn from(t: &d::TestCase) -> Self {
        Self {
            audit: (&t.audit).into(),
            feature_id: t.feature_id,
            name: t.data.name.clone(),
            description: t.data.description.clone(),
            preconditions: t.data.preconditions.clone(),
            priority: t.data.priority,
            status: t.data.status,
            tags: t.data.tags.clone(),
            origin: t.origin,
            generated_from_model_id: t.generated_from_model_id,
            implementation_url: t.data.implementation_url.clone(),
            backlog_url: t.data.backlog_url.clone(),
            steps: t
                .data
                .steps
                .iter()
                .map(|s| TestStepDto {
                    order: s.order,
                    action: s.action.clone(),
                    expected: s.expected.clone(),
                    data: s.data.clone(),
                })
                .collect(),
            data_table: t.data.data_table.clone(),
            assignments: t.assignments.iter().map(Into::into).collect(),
            last_result: t.last_result.as_ref().map(Into::into),
            threat_ids: t.threat_ids.clone(),
        }
    }
}

impl TestCaseDto {
    /// Converts back to domain data (used by import).
    pub fn to_data(&self) -> d::TestCaseData {
        d::TestCaseData {
            name: self.name.clone(),
            description: self.description.clone(),
            preconditions: self.preconditions.clone(),
            priority: self.priority,
            status: self.status,
            tags: self.tags.clone(),
            steps: self
                .steps
                .iter()
                .enumerate()
                .map(|(i, s)| d::TestStep {
                    order: i as i32 + 1,
                    action: s.action.clone(),
                    expected: s.expected.clone(),
                    data: s.data.clone(),
                })
                .collect(),
            implementation_url: self.implementation_url.clone(),
            backlog_url: self.backlog_url.clone(),
            data_table: self.data_table.clone(),
        }
    }
}

// ---------- generation & coverage ----------

/// Body of `POST /models/{id}/generate`.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GenerationRequest {
    pub criterion: d::CoverageCriterion,
    pub seed: Option<i64>,
    pub max_path_length: Option<i64>,
    /// `reach-element`: a state or transition of the model.
    #[serde(default)]
    pub target_id: Option<Uuid>,
    /// `random`: stop after this many test cases.
    #[serde(default)]
    pub stop_after_tests: Option<i64>,
    /// `random`: stop once this percentage of transitions is covered.
    #[serde(default)]
    pub stop_at_coverage: Option<i64>,
    /// Test data per path: `none` (default), `boundary` or `pairwise` (needs variables with partitions).
    #[serde(default)]
    pub data: Option<String>,
    /// Most data rows per path (1..=1000, default 100).
    #[serde(default)]
    pub max_data_rows: Option<i64>,
    /// Generate across the models of the feature that are linked to this one through shared states
    /// (ADR 0030).
    #[serde(default)]
    pub compose: bool,
    #[serde(default)]
    pub save: bool,
}

/// Covered/total pair.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CoverageCount {
    pub covered: usize,
    pub total: usize,
    /// Covered elements whose covering test cases all last passed; absent without results data.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub passing: Option<usize>,
}

/// Coverage report.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CoverageDto {
    pub states: CoverageCount,
    pub transitions: CoverageCount,
    pub uncovered_state_ids: Vec<Uuid>,
    pub uncovered_transition_ids: Vec<Uuid>,
    /// Requirement tags of the model's elements; absent when nothing is tagged.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub requirements: Option<CoverageCount>,
    /// Tags no covered element carries.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub uncovered_requirements: Vec<String>,
}

impl From<&tm_generation::CoverageReport> for CoverageDto {
    fn from(c: &tm_generation::CoverageReport) -> Self {
        Self {
            states: CoverageCount {
                covered: c.states_covered,
                total: c.states_total,
                passing: None,
            },
            transitions: CoverageCount {
                covered: c.transitions_covered,
                total: c.transitions_total,
                passing: None,
            },
            uncovered_state_ids: c.uncovered_state_ids.clone(),
            uncovered_transition_ids: c.uncovered_transition_ids.clone(),
            requirements: (c.requirements_total > 0).then_some(CoverageCount {
                covered: c.requirements_covered,
                total: c.requirements_total,
                passing: None,
            }),
            uncovered_requirements: c.uncovered_requirements.clone(),
        }
    }
}

/// Skipped path.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkippedPathDto {
    pub transition_ids: Vec<Uuid>,
    pub reason: String,
}

/// Generation result.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GenerationResultDto {
    pub seed: i64,
    pub test_cases: Vec<TestCaseDto>,
    pub coverage: CoverageDto,
    pub skipped_paths: Vec<SkippedPathDto>,
}

// ---------- explorer ----------

/// Tree model node.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TreeModelDto {
    pub id: Uuid,
    pub name: String,
    pub status: d::ModelStatus,
}

/// Tree feature node.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TreeFeatureDto {
    pub id: Uuid,
    pub name: String,
    pub models: Vec<TreeModelDto>,
}

/// Tree component node.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TreeComponentDto {
    pub id: Uuid,
    pub name: String,
    pub features: Vec<TreeFeatureDto>,
}

/// Explorer tree.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProjectTreeDto {
    pub components: Vec<TreeComponentDto>,
}

impl From<&[tm_storage::TreeComponent]> for ProjectTreeDto {
    fn from(tree: &[tm_storage::TreeComponent]) -> Self {
        Self {
            components: tree
                .iter()
                .map(|c| TreeComponentDto {
                    id: c.id,
                    name: c.name.clone(),
                    features: c
                        .features
                        .iter()
                        .map(|f| TreeFeatureDto {
                            id: f.id,
                            name: f.name.clone(),
                            models: f
                                .models
                                .iter()
                                .map(|m| TreeModelDto {
                                    id: m.id,
                                    name: m.name.clone(),
                                    status: m.status,
                                })
                                .collect(),
                        })
                        .collect(),
                })
                .collect(),
        }
    }
}

/// Search hit.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SearchHitDto {
    #[serde(rename = "type")]
    pub hit_type: String,
    pub id: Uuid,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub snippet: Option<String>,
}

impl From<&tm_storage::SearchHit> for SearchHitDto {
    fn from(h: &tm_storage::SearchHit) -> Self {
        Self {
            hit_type: match h.hit_type {
                tm_storage::SearchType::Component => "component",
                tm_storage::SearchType::Feature => "feature",
                tm_storage::SearchType::Model => "model",
                tm_storage::SearchType::TestCase => "testCase",
            }
            .into(),
            id: h.id,
            name: h.name.clone(),
            snippet: h.snippet.clone(),
        }
    }
}

// ---------- AI ----------

/// Body of `POST /ai/proposals`.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProposalRequestDto {
    pub kind: d::ProposalKind,
    pub feature_id: Uuid,
    pub model_id: Option<Uuid>,
    pub prompt: Option<String>,
    pub count: Option<u32>,
    #[serde(default)]
    pub preview_context: bool,
}

/// Proposal.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProposalDto {
    pub id: Uuid,
    pub project_id: Uuid,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub feature_id: Option<Uuid>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub model_id: Option<Uuid>,
    pub kind: d::ProposalKind,
    pub status: d::ProposalStatus,
    pub payload: serde_json::Value,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rationale: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub resulting_entity_id: Option<Uuid>,
    pub created_at: DateTime<Utc>,
}

impl From<&d::Proposal> for ProposalDto {
    fn from(p: &d::Proposal) -> Self {
        Self {
            id: p.id,
            project_id: p.project_id,
            feature_id: p.feature_id,
            model_id: p.model_id,
            kind: p.kind,
            status: p.status,
            payload: p.payload.clone(),
            rationale: p.rationale.clone(),
            source: p.source.clone(),
            resulting_entity_id: p.resulting_entity_id,
            created_at: p.created_at,
        }
    }
}

/// Body of `POST /proposals/{id}/accept`.
#[derive(Debug, Clone, Default, Deserialize)]
pub struct AcceptProposal {
    pub payload: Option<serde_json::Value>,
}

/// Body of `POST /proposals/{id}/reject`.
#[derive(Debug, Clone, Default, Deserialize)]
pub struct RejectProposal {
    pub reason: Option<String>,
}

/// Payload of a `states-and-transitions` proposal.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ElementsPayload {
    #[serde(default)]
    pub states: Vec<StateInput>,
    #[serde(default)]
    pub transitions: Vec<TransitionInput>,
}

/// Payload of a `test-data` proposal.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TestDataPayload {
    pub variables: Vec<tm_domain::VariablePartitions>,
}

/// Payload of a `feature-description` proposal.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FeatureDescriptionPayload {
    pub scenario_description: String,
}

/// Job.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JobDto {
    pub id: Uuid,
    pub status: d::JobStatus,
    pub proposal_ids: Vec<Uuid>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<crate::error::Problem>,
}

impl From<&d::Job> for JobDto {
    fn from(j: &d::Job) -> Self {
        Self {
            id: j.id,
            status: j.status,
            proposal_ids: j.proposal_ids.clone(),
            error: j.error.as_ref().map(|msg| {
                ApiError::new(axum::http::StatusCode::BAD_GATEWAY, msg.clone()).problem()
            }),
        }
    }
}

/// AI settings (secrets are never returned).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiSettingsDto {
    pub provider: d::AiProvider,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub base_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    #[serde(default)]
    pub secret_configured: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_tokens_per_request: Option<i32>,
}

/// AI settings input.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiSettingsInput {
    pub provider: Option<d::AiProvider>,
    pub base_url: Option<String>,
    pub model: Option<String>,
    pub max_tokens_per_request: Option<i32>,
    pub api_key: Option<String>,
}

// ---------- test results ----------

/// An imported result.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TestResultDto {
    pub id: Uuid,
    pub test_case_id: Uuid,
    pub run_id: String,
    pub status: d::ResultStatus,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub duration_ms: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
    pub executed_at: DateTime<Utc>,
    pub source: String,
}

impl From<&d::TestResult> for TestResultDto {
    fn from(r: &d::TestResult) -> Self {
        Self {
            id: r.id,
            test_case_id: r.test_case_id,
            run_id: r.run_id.clone(),
            status: r.status,
            duration_ms: r.duration_ms,
            message: r.message.clone(),
            executed_at: r.executed_at,
            source: r.source.clone(),
        }
    }
}

/// Outcome of an import.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ImportReportDto {
    pub dry_run: bool,
    pub total: usize,
    pub matched: usize,
    pub recorded: u64,
    pub duplicates: usize,
    pub unmatched: Vec<String>,
    pub ambiguous: Vec<String>,
}

// ---------- simulation ----------

/// `POST /models/{modelId}/simulate` body.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SimulationRequest {
    pub graph: ModelInput,
    pub state_id: Option<Uuid>,
    pub env: Option<serde_json::Map<String, serde_json::Value>>,
    pub take: Option<Uuid>,
}

/// One outgoing transition in a simulation step.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SimTransitionDto {
    pub transition_id: Uuid,
    pub enabled: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
}

/// Result of a simulation step.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SimulationStepDto {
    pub state_id: Uuid,
    pub env: serde_json::Map<String, serde_json::Value>,
    pub r#final: bool,
    pub transitions: Vec<SimTransitionDto>,
}

/// A variable value as JSON.
pub fn value_to_json(v: &d::expr::Value) -> serde_json::Value {
    match v {
        d::expr::Value::Bool(b) => serde_json::Value::Bool(*b),
        d::expr::Value::Int(i) => serde_json::Value::from(*i),
        d::expr::Value::Str(s) => serde_json::Value::String(s.clone()),
    }
}

/// Variable values from JSON, typed by the model's variables; unset ones keep their initial value.
pub fn env_from_json(
    vars: &[d::Variable],
    json: &serde_json::Map<String, serde_json::Value>,
) -> Result<d::expr::Env, ApiError> {
    let mut env = d::expr::initial_env(vars);
    for (name, value) in json {
        let var = vars
            .iter()
            .find(|v| &v.name == name)
            .ok_or_else(|| ApiError::unprocessable(format!("env: unknown variable '{name}'")))?;
        let typed = match (var.var_type, value) {
            (d::VariableType::Boolean, serde_json::Value::Bool(b)) => d::expr::Value::Bool(*b),
            (d::VariableType::Integer, serde_json::Value::Number(n)) if n.is_i64() => {
                d::expr::Value::Int(n.as_i64().unwrap_or_default())
            }
            (d::VariableType::String, serde_json::Value::String(s)) => {
                d::expr::Value::Str(s.clone())
            }
            _ => {
                let kind = match var.var_type {
                    d::VariableType::Boolean => "boolean",
                    d::VariableType::Integer => "integer",
                    d::VariableType::String => "string",
                };
                return Err(ApiError::unprocessable(format!(
                    "env: '{name}' must be a {kind}"
                )));
            }
        };
        env.insert(name.clone(), typed);
    }
    Ok(env)
}

// ---------- stale tests ----------

/// Why a generated test case no longer fits its model.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StaleReasonDto {
    pub code: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub step_order: Option<i32>,
    pub message: String,
}

impl From<&tm_generation::StaleReason> for StaleReasonDto {
    fn from(r: &tm_generation::StaleReason) -> Self {
        Self {
            code: r.code.as_str().to_owned(),
            step_order: r.step_order,
            message: r.message.clone(),
        }
    }
}

/// A stale generated test case.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StaleTestDto {
    pub test_case_id: Uuid,
    pub reasons: Vec<StaleReasonDto>,
}

// ---------- traceability ----------

/// Model element of a traced test case; exactly one of the two ids is set.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceElementDto {
    pub model_id: Uuid,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub state_id: Option<Uuid>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub transition_id: Option<Uuid>,
}

/// Test case in a trace.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceTestCaseDto {
    pub id: Uuid,
    pub name: String,
    pub feature_id: Uuid,
    pub component_id: Uuid,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub implementation_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_result: Option<TestResultDto>,
    pub elements: Vec<TraceElementDto>,
}

impl From<&tm_storage::TraceTestCase> for TraceTestCaseDto {
    fn from(t: &tm_storage::TraceTestCase) -> Self {
        Self {
            id: t.id,
            name: t.name.clone(),
            feature_id: t.feature_id,
            component_id: t.component_id,
            implementation_url: t.implementation_url.clone(),
            last_result: t.last_result.as_ref().map(Into::into),
            elements: t
                .elements
                .iter()
                .map(|e| {
                    let (state_id, transition_id) = match e.target {
                        d::AssignmentTarget::State(s) => (Some(s), None),
                        d::AssignmentTarget::Transition(t) => (None, Some(t)),
                    };
                    TraceElementDto {
                        model_id: e.model_id,
                        state_id,
                        transition_id,
                    }
                })
                .collect(),
        }
    }
}

/// Backlog item with its test cases.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceItemDto {
    pub backlog_url: String,
    pub test_cases: Vec<TraceTestCaseDto>,
}

/// A requirement tag with its tagged elements and covering test cases.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceRequirementDto {
    pub requirement: String,
    pub tagged_elements: Vec<TraceElementDto>,
    pub test_case_ids: Vec<Uuid>,
}

/// Counts of a trace.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceSummaryDto {
    pub backlog_items: i64,
    pub test_cases: i64,
    pub untraced: i64,
    pub unimplemented: i64,
    pub no_elements: i64,
    pub untested_requirements: i64,
}

/// `GET /projects/{projectId}/traceability` response.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceabilityDto {
    pub items: Vec<TraceItemDto>,
    pub untraced: Vec<TraceTestCaseDto>,
    pub requirements: Vec<TraceRequirementDto>,
    pub summary: TraceSummaryDto,
}

impl From<&tm_storage::Traceability> for TraceabilityDto {
    fn from(t: &tm_storage::Traceability) -> Self {
        Self {
            items: t
                .items
                .iter()
                .map(|i| TraceItemDto {
                    backlog_url: i.backlog_url.clone(),
                    test_cases: i.test_cases.iter().map(Into::into).collect(),
                })
                .collect(),
            untraced: t.untraced.iter().map(Into::into).collect(),
            requirements: t
                .requirements
                .iter()
                .map(|r| TraceRequirementDto {
                    requirement: r.requirement.clone(),
                    tagged_elements: r
                        .elements
                        .iter()
                        .map(|e| {
                            let (state_id, transition_id) = match e.target {
                                d::AssignmentTarget::State(s) => (Some(s), None),
                                d::AssignmentTarget::Transition(t) => (None, Some(t)),
                            };
                            TraceElementDto {
                                model_id: e.model_id,
                                state_id,
                                transition_id,
                            }
                        })
                        .collect(),
                    test_case_ids: r.test_cases.clone(),
                })
                .collect(),
            summary: TraceSummaryDto {
                backlog_items: t.summary.backlog_items,
                test_cases: t.summary.test_cases,
                untraced: t.summary.untraced,
                unimplemented: t.summary.unimplemented,
                no_elements: t.summary.no_elements,
                untested_requirements: t.summary.untested_requirements,
            },
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn input(implementation: Option<&str>, backlog: Option<&str>) -> TestCaseInput {
        serde_json::from_value(serde_json::json!({
            "name": "t",
            "steps": [],
            "implementationUrl": implementation,
            "backlogUrl": backlog,
        }))
        .unwrap()
    }

    /// FR-025
    #[test]
    fn valid_links_become_separate_fields() {
        let (data, _) = input(Some("https://git/1"), Some(" https://jira/TM-1 "))
            .into_parts()
            .unwrap();
        assert_eq!(data.implementation_url.as_deref(), Some("https://git/1"));
        assert_eq!(data.backlog_url.as_deref(), Some("https://jira/TM-1"));
        assert_eq!(data.description, None);
    }

    /// FR-025: a bad link is rejected and the error names the field.
    #[test]
    fn invalid_link_names_the_field() {
        let err = input(Some("javascript:alert(1)"), None)
            .into_parts()
            .unwrap_err();
        assert_eq!(err.status, axum::http::StatusCode::BAD_REQUEST);
        assert_eq!(err.errors[0].field, "implementationUrl");
        let err = input(None, Some("ftp://x/y")).into_parts().unwrap_err();
        assert_eq!(err.errors[0].field, "backlogUrl");
    }

    #[test]
    fn blank_link_means_no_link() {
        let (data, _) = input(Some("  "), Some("")).into_parts().unwrap();
        assert_eq!((data.implementation_url, data.backlog_url), (None, None));
    }
}

/// One row of `GET /test-cases`: a test case with the place it lives in (ADR 0069).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TestCaseRowDto {
    pub number: i64,
    pub test_case: TestCaseDto,
    pub project_id: Uuid,
    pub project_name: String,
    pub component_id: Uuid,
    pub component_name: String,
    pub feature_name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model_id: Option<Uuid>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub state_id: Option<Uuid>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub state_name: Option<String>,
}

/// Page of `GET /test-cases`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TestCaseRowPage {
    pub items: Vec<TestCaseRowDto>,
    /// Number of test cases matching the filter.
    pub total: i64,
}

impl From<&tm_storage::TenantTestRow> for TestCaseRowDto {
    fn from(r: &tm_storage::TenantTestRow) -> Self {
        Self {
            number: r.number,
            test_case: (&r.test_case).into(),
            project_id: r.project_id,
            project_name: r.project_name.clone(),
            component_id: r.component_id,
            component_name: r.component_name.clone(),
            feature_name: r.feature_name.clone(),
            model_id: r.model_id,
            model_name: r.model_name.clone(),
            state_id: r.state_id,
            state_name: r.state_name.clone(),
        }
    }
}

/// One value of a facet or group (ADR 0070).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TestValueDto {
    pub key: String,
    pub label: String,
    pub count: i64,
}

/// `GET /test-cases/facets`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TestFacetDto {
    pub field: String,
    pub total: i64,
    pub values: Vec<TestValueDto>,
}

/// `GET /test-cases/groups`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TestGroupsDto {
    pub by: String,
    pub total: i64,
    pub groups: Vec<TestValueDto>,
}

/// One run in the trends of a project (`TestResultTrends`).
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RunTrendDto {
    pub run_id: String,
    pub executed_at: DateTime<Utc>,
    pub passed: i64,
    pub failed: i64,
    pub skipped: i64,
    pub error: i64,
    /// Passed over passed, failed and errored (skipped ones do not count); absent when none of those ran.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pass_rate: Option<f64>,
}

impl From<&tm_storage::RunTrend> for RunTrendDto {
    fn from(r: &tm_storage::RunTrend) -> Self {
        let counted = r.passed + r.failed + r.error;
        Self {
            run_id: r.run_id.clone(),
            executed_at: r.executed_at,
            passed: r.passed,
            failed: r.failed,
            skipped: r.skipped,
            error: r.error,
            pass_rate: (counted > 0).then(|| r.passed as f64 / counted as f64),
        }
    }
}

/// A test case that flips between runs.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct FlakyTestDto {
    pub test_case_id: Uuid,
    pub name: String,
    pub runs: i64,
    pub flips: i64,
    pub failures: i64,
    pub last_passed: bool,
}

/// A model's results in one run.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ModelRunPointDto {
    pub run_id: String,
    pub executed: i64,
    pub passed: i64,
}

/// A model's results over the runs.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ModelTrendDto {
    pub model_id: Uuid,
    pub name: String,
    pub assigned: i64,
    pub points: Vec<ModelRunPointDto>,
}

/// `GET /projects/{projectId}/test-results/trends`.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TestResultTrendsDto {
    /// Oldest first.
    pub runs: Vec<RunTrendDto>,
    pub flaky_min_flips: i64,
    pub flaky: Vec<FlakyTestDto>,
    pub models: Vec<ModelTrendDto>,
}

impl From<&tm_storage::ResultTrends> for TestResultTrendsDto {
    fn from(t: &tm_storage::ResultTrends) -> Self {
        Self {
            runs: t.runs.iter().map(Into::into).collect(),
            flaky_min_flips: tm_storage::FLAKY_MIN_FLIPS,
            flaky: t
                .flaky
                .iter()
                .map(|f| FlakyTestDto {
                    test_case_id: f.test_case_id,
                    name: f.name.clone(),
                    runs: f.runs,
                    flips: f.flips,
                    failures: f.failures,
                    last_passed: f.last_passed,
                })
                .collect(),
            models: t
                .models
                .iter()
                .map(|m| ModelTrendDto {
                    model_id: m.model_id,
                    name: m.name.clone(),
                    assigned: m.assigned,
                    points: m
                        .points
                        .iter()
                        .map(|p| ModelRunPointDto {
                            run_id: p.run_id.clone(),
                            executed: p.executed,
                            passed: p.passed,
                        })
                        .collect(),
                })
                .collect(),
        }
    }
}
