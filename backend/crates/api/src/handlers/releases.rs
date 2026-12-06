//! Release versions (ADR 0062): what changed since the last release baseline, and a change log of the model's items.
//! Read only; built from the baselines (a baseline with a `releaseLabel` marks a release) and the items' own
//! created and updated times. The model keeps no record of who changed what, so the log has no author.

use axum::extract::State;
use axum::Json;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use tm_domain::threat::assurance;
use uuid::Uuid;

use super::threat_model::snapshot_of;
use crate::error::ApiResult;
use crate::extract::{ApiPath, ApiQuery};
use crate::threat_dto::{BaselineDto, ComparisonDto, View};
use crate::AppState;

/// The newest baseline that marks a release.
async fn last_release(state: &AppState, tm: Uuid) -> ApiResult<Option<tm_storage::BaselineMeta>> {
    Ok(state
        .store
        .list_baselines(tm)
        .await?
        .into_iter()
        .find(|b| b.release_label.is_some()))
}

/// `ReleaseSummary`.
#[derive(Debug, Serialize)]
pub struct SummaryDto {
    /// The last release baseline; absent when no baseline has a release label.
    pub release: Option<BaselineDto>,
    /// Threats and controls added, removed or changed since then.
    pub comparison: Option<ComparisonDto>,
}

/// `GET /threat-models/{id}/release-summary`
pub async fn summary(
    State(state): State<AppState>,
    ApiPath(tm): ApiPath<Uuid>,
) -> ApiResult<Json<SummaryDto>> {
    let agg = state.store.load_threat_model(tm).await?;
    let Some(meta) = last_release(&state, tm).await? else {
        return Ok(Json(SummaryDto {
            release: None,
            comparison: None,
        }));
    };
    let (_, snapshot) = snapshot_of(&state, tm, meta.id).await?;
    let (live_threats, live_controls) = View::new(&agg, Utc::now().date_naive()).digests();
    let (base_threats, base_controls) = snapshot.digests();
    Ok(Json(SummaryDto {
        release: Some((&meta).into()),
        comparison: Some(
            assurance::diff(&base_threats, &live_threats, &base_controls, &live_controls).into(),
        ),
    }))
}

/// `ChangesQuery`.
#[derive(Debug, Deserialize)]
pub struct ChangesQuery {
    /// Changes after this time; default: the last release baseline, else everything.
    #[serde(default)]
    pub since: Option<DateTime<Utc>>,
}

/// `ChangeItem`.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ItemDto {
    pub kind: &'static str,
    pub id: Uuid,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub display_id: Option<String>,
    pub name: String,
    /// `added` or `updated`.
    pub change: &'static str,
    pub at: DateTime<Utc>,
}

/// `ChangeLog`.
#[derive(Debug, Serialize)]
pub struct LogDto {
    pub since: Option<DateTime<Utc>>,
    pub items: Vec<ItemDto>,
    /// More items changed than are listed.
    pub truncated: bool,
}

const MAX_ITEMS: usize = 200;

/// `GET /threat-models/{id}/changes?since=`
pub async fn changes(
    State(state): State<AppState>,
    ApiPath(tm): ApiPath<Uuid>,
    ApiQuery(q): ApiQuery<ChangesQuery>,
) -> ApiResult<Json<LogDto>> {
    let agg = state.store.load_threat_model(tm).await?;
    let since = match q.since {
        Some(s) => Some(s),
        None => last_release(&state, tm).await?.map(|b| b.created_at),
    };
    let mut items: Vec<ItemDto> = Vec::new();
    let mut add =
        |kind: &'static str, a: &tm_domain::Audit, display_id: Option<String>, name: String| {
            let (added, touched) = match since {
                Some(s) => (a.created_at > s, a.updated_at > s),
                None => (true, true),
            };
            if touched {
                items.push(ItemDto {
                    kind,
                    id: a.id,
                    display_id,
                    name,
                    change: if added { "added" } else { "updated" },
                    at: a.updated_at,
                });
            }
        };
    for t in &agg.threats {
        add(
            "threat",
            &t.audit,
            Some(t.display_id()),
            t.fields.title.clone(),
        );
    }
    for c in &agg.controls {
        add(
            "control",
            &c.audit,
            Some(c.display_id()),
            c.fields.name.clone(),
        );
    }
    for c in &agg.arch.components {
        add("component", &c.audit, None, c.fields.name.clone());
    }
    for f in &agg.arch.flows {
        add(
            "flow",
            &f.audit,
            None,
            f.fields.label.clone().unwrap_or_else(|| "Data flow".into()),
        );
    }
    for z in &agg.arch.zones {
        add("zone", &z.audit, None, z.fields.name.clone());
    }
    for a in &agg.arch.assets {
        add("asset", &a.audit, None, a.fields.name.clone());
    }
    items.sort_by(|a, b| b.at.cmp(&a.at).then_with(|| a.name.cmp(&b.name)));
    let truncated = items.len() > MAX_ITEMS;
    items.truncate(MAX_ITEMS);
    Ok(Json(LogDto {
        since,
        items,
        truncated,
    }))
}
