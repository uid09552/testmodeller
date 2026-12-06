//! Attack trees (ADR 0061): threats that are ways to reach another threat (the goal). Read-only and computed on
//! read. The roll-up of a goal's likelihood is for display only and never writes a rating.

use std::collections::{HashMap, HashSet};

use axum::extract::State;
use axum::Json;
use serde::Serialize;
use tm_domain::threat::{ChildOperator, RiskLevel, Threat, ThreatStatus};
use uuid::Uuid;

use crate::error::ApiResult;
use crate::extract::ApiPath;
use crate::AppState;
use tm_storage::ThreatModelAggregate;

const MAX_DEPTH: usize = 20;

/// `AttackTreeNode`.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NodeDto {
    pub id: Uuid,
    pub display_id: String,
    pub title: String,
    pub status: ThreatStatus,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub level: Option<RiskLevel>,
    /// The threat's own current likelihood (1 to 5), if rated.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub likelihood: Option<u8>,
    pub operator: ChildOperator,
    /// Likelihood implied by the children: the highest of them for `or`, the lowest for `and`. Display only.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rolled_up_likelihood: Option<u8>,
    /// Some children (not dismissed) have no rating, so the roll-up covers only the rated ones.
    pub partial: bool,
    pub children: Vec<NodeDto>,
}

/// `AttackTrees`.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TreesDto {
    pub trees: Vec<NodeDto>,
    /// Threats that are neither a goal nor a step.
    pub standalone: usize,
}

fn node(
    agg: &ThreatModelAggregate,
    t: &Threat,
    kids: &HashMap<Uuid, Vec<&Threat>>,
    seen: &mut HashSet<Uuid>,
    depth: usize,
) -> NodeDto {
    seen.insert(t.audit.id);
    let mut children: Vec<NodeDto> = Vec::new();
    if depth < MAX_DEPTH {
        for c in kids.get(&t.audit.id).into_iter().flatten() {
            if !seen.contains(&c.audit.id) {
                children.push(node(agg, c, kids, seen, depth + 1));
            }
        }
    }
    let live: Vec<&NodeDto> = children
        .iter()
        .filter(|c| c.status != ThreatStatus::Dismissed)
        .collect();
    // A step's own likelihood, or what its own steps imply.
    let value = |c: &NodeDto| c.rolled_up_likelihood.or(c.likelihood);
    let vals: Vec<u8> = live.iter().filter_map(|c| value(c)).collect();
    let rolled = match t.fields.child_operator {
        ChildOperator::Or => vals.iter().copied().max(),
        ChildOperator::And => vals.iter().copied().min(),
    };
    NodeDto {
        id: t.audit.id,
        display_id: t.display_id(),
        title: t.fields.title.clone(),
        status: t.fields.status,
        level: t
            .fields
            .current
            .map(|r| agg.model.thresholds.level(r.score())),
        likelihood: t.fields.current.map(|r| r.likelihood),
        operator: t.fields.child_operator,
        rolled_up_likelihood: rolled,
        partial: !live.is_empty() && vals.len() < live.len(),
        children,
    }
}

/// `GET /threat-models/{id}/attack-trees`: every goal (a threat with steps and no goal above it) as a tree.
pub async fn trees(
    State(state): State<AppState>,
    ApiPath(tm): ApiPath<Uuid>,
) -> ApiResult<Json<TreesDto>> {
    let agg = state.store.load_threat_model(tm).await?;
    let mut kids: HashMap<Uuid, Vec<&Threat>> = HashMap::new();
    for t in &agg.threats {
        if let Some(p) = t.fields.parent_id {
            kids.entry(p).or_default().push(t);
        }
    }
    let mut seen = HashSet::new();
    let mut trees = Vec::new();
    for t in &agg.threats {
        if t.fields.parent_id.is_none() && kids.contains_key(&t.audit.id) {
            trees.push(node(&agg, t, &kids, &mut seen, 0));
        }
    }
    let standalone = agg
        .threats
        .iter()
        .filter(|t| t.fields.parent_id.is_none() && !kids.contains_key(&t.audit.id))
        .count();
    Ok(Json(TreesDto { trees, standalone }))
}
