//! Management view, pipeline gate and security debt (ADR 0060). All read-only and computed on read: ratings and
//! statuses are never changed here.

use std::collections::BTreeMap;

use axum::extract::State;
use axum::Json;
use chrono::{Duration, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use tm_domain::threat::risk;
use tm_domain::threat::{RiskLevel, Threat, ThreatStatus};
use uuid::Uuid;

use crate::error::{ApiError, ApiResult};
use crate::extract::{ApiPath, ApiQuery};
use crate::threat_dto::SnapshotDto;
use crate::AppState;
use tm_storage::ThreatModelAggregate;

/// Days before an acceptance lapses that it counts as "expiring".
const EXPIRING_DAYS: i64 = 30;
const TOP_RISKS: usize = 5;
const TREND_POINTS: usize = 12;

fn rank(l: RiskLevel) -> u8 {
    match l {
        RiskLevel::Low => 1,
        RiskLevel::Moderate => 2,
        RiskLevel::High => 3,
        RiskLevel::Critical => 4,
    }
}

fn level_of(agg: &ThreatModelAggregate, th: &Threat) -> Option<RiskLevel> {
    th.fields
        .current
        .map(|r| agg.model.thresholds.level(r.score()))
}

/// `ThreatRef`: a threat in one of the lists.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RefDto {
    pub id: Uuid,
    pub display_id: String,
    pub title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub level: Option<RiskLevel>,
}

fn reference(agg: &ThreatModelAggregate, th: &Threat) -> RefDto {
    RefDto {
        id: th.audit.id,
        display_id: th.display_id(),
        title: th.fields.title.clone(),
        level: level_of(agg, th),
    }
}

fn open_threats(agg: &ThreatModelAggregate, today: NaiveDate) -> impl Iterator<Item = &Threat> {
    agg.threats
        .iter()
        .filter(move |t| risk::effective_status(t, today) == ThreatStatus::Open)
}

fn level_counts<I: IntoIterator<Item = Option<RiskLevel>>>(levels: I) -> BTreeMap<String, usize> {
    let mut m: BTreeMap<String, usize> = ["low", "moderate", "high", "critical", "not-assessed"]
        .iter()
        .map(|k| ((*k).to_owned(), 0))
        .collect();
    for l in levels {
        *m.entry(l.map_or("not-assessed", RiskLevel::as_str).to_owned())
            .or_default() += 1;
    }
    m
}

// ---- gate ----

/// `GateQuery`.
#[derive(Debug, Deserialize)]
pub struct GateQuery {
    #[serde(default)]
    pub level: Option<RiskLevel>,
    /// Also fail while a data flow crosses a trust boundary in cleartext (off by default).
    #[serde(default, rename = "blockCleartextCrossings")]
    pub block_cleartext_crossings: bool,
}

/// `FlowRef`: a data flow in a gate result.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FlowRefDto {
    pub id: Uuid,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub protocol: Option<String>,
}

/// `GateResult`.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GateDto {
    pub pass: bool,
    pub threshold: RiskLevel,
    pub blocking: Vec<RefDto>,
    /// Flows that cross a trust boundary in cleartext; judged only with `blockCleartextCrossings`, else empty.
    pub cleartext_crossings: Vec<FlowRefDto>,
    /// Open threats without a current rating: not judged by the gate, but listed so they are not forgotten.
    pub unassessed: usize,
}

/// `GET /threat-models/{id}/gate?level=`: fails while a threat is open at or above the level. A threat whose
/// acceptance is still valid is not open; one whose acceptance has lapsed is.
pub async fn gate(
    State(state): State<AppState>,
    ApiPath(tm): ApiPath<Uuid>,
    ApiQuery(q): ApiQuery<GateQuery>,
) -> ApiResult<Json<GateDto>> {
    let threshold = q.level.unwrap_or(RiskLevel::High);
    let agg = state.store.load_threat_model(tm).await?;
    let today = Utc::now().date_naive();
    let mut blocking: Vec<(u8, RefDto)> = Vec::new();
    let mut unassessed = 0;
    for th in open_threats(&agg, today) {
        match level_of(&agg, th) {
            Some(l) if rank(l) >= rank(threshold) => blocking.push((
                th.fields.current.map_or(0, |r| r.score()),
                reference(&agg, th),
            )),
            Some(_) => {}
            None => unassessed += 1,
        }
    }
    blocking.sort_by(|a, b| {
        b.0.cmp(&a.0)
            .then_with(|| a.1.display_id.cmp(&b.1.display_id))
    });
    let blocking: Vec<RefDto> = blocking.into_iter().map(|(_, r)| r).collect();
    let cleartext_crossings = if q.block_cleartext_crossings {
        cleartext_flows(&agg)
    } else {
        Vec::new()
    };
    Ok(Json(GateDto {
        pass: blocking.is_empty() && cleartext_crossings.is_empty(),
        threshold,
        blocking,
        cleartext_crossings,
        unassessed,
    }))
}

/// Flows that cross a trust boundary without encryption (ADR 0071), by name.
fn cleartext_flows(agg: &ThreatModelAggregate) -> Vec<FlowRefDto> {
    let name = |id| {
        agg.arch
            .component(id)
            .map_or_else(String::new, |c| c.fields.name.clone())
    };
    let mut out: Vec<FlowRefDto> = agg
        .arch
        .flows
        .iter()
        .filter(|f| {
            tm_domain::threat::arch::crossing(&agg.arch, f).crosses
                && tm_domain::threat::protocols::is_cleartext(
                    f.fields.protocol.as_deref(),
                    f.fields.encrypted,
                )
        })
        .map(|f| FlowRefDto {
            id: f.audit.id,
            name: format!(
                "{} → {}",
                name(f.fields.source_id),
                name(f.fields.target_id)
            ),
            protocol: f.fields.protocol.clone(),
        })
        .collect();
    out.sort_by(|a, b| a.name.cmp(&b.name));
    out
}

// ---- security debt ----

/// `SecurityDebtItem`.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DebtDto {
    #[serde(flatten)]
    pub threat: RefDto,
    pub acceptance_expires: NaiveDate,
    pub accepted_by: Option<String>,
    pub rationale: Option<String>,
    /// `active`, `expiring` (within 30 days) or `expired` (the threat is open again).
    pub state: &'static str,
}

fn debt(agg: &ThreatModelAggregate, today: NaiveDate) -> Vec<DebtDto> {
    let mut v: Vec<DebtDto> = agg
        .threats
        .iter()
        .filter(|t| t.fields.status == ThreatStatus::Accepted)
        .filter_map(|t| {
            let due = t.fields.acceptance_expires?;
            let state = if due < today {
                "expired"
            } else if due <= today + Duration::days(EXPIRING_DAYS) {
                "expiring"
            } else {
                "active"
            };
            Some(DebtDto {
                threat: reference(agg, t),
                acceptance_expires: due,
                accepted_by: t.fields.accepted_by.clone(),
                rationale: t.fields.acceptance_rationale.clone(),
                state,
            })
        })
        .collect();
    v.sort_by_key(|d| d.acceptance_expires);
    v
}

/// `GET /threat-models/{id}/security-debt`: accepted threats with a due date, earliest first.
pub async fn security_debt(
    State(state): State<AppState>,
    ApiPath(tm): ApiPath<Uuid>,
) -> ApiResult<Json<Vec<DebtDto>>> {
    let agg = state.store.load_threat_model(tm).await?;
    Ok(Json(debt(&agg, Utc::now().date_naive())))
}

// ---- management view ----

/// `TrendPoint`: open threats by level at a baseline, or now.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrendDto {
    pub label: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub baseline_id: Option<Uuid>,
    pub at: chrono::DateTime<Utc>,
    pub open_by_level: BTreeMap<String, usize>,
}

/// `DebtTotals`.
#[derive(Debug, Serialize)]
pub struct DebtTotals {
    pub active: usize,
    pub expiring: usize,
    pub expired: usize,
}

/// `ManagementView`.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ManagementDto {
    pub open_by_level: BTreeMap<String, usize>,
    pub top_risks: Vec<RefDto>,
    pub trend: Vec<TrendDto>,
    pub debt: DebtTotals,
}

/// `GET /threat-models/{id}/management`: the numbers a manager needs, without the engineer's detail.
pub async fn management(
    State(state): State<AppState>,
    ApiPath(tm): ApiPath<Uuid>,
) -> ApiResult<Json<ManagementDto>> {
    let agg = state.store.load_threat_model(tm).await?;
    let today = Utc::now().date_naive();
    let open_by_level = level_counts(open_threats(&agg, today).map(|t| level_of(&agg, t)));
    let mut ranked: Vec<(u8, &Threat)> = open_threats(&agg, today)
        .filter(|t| t.fields.current.is_some())
        .map(|t| (t.fields.current.map_or(0, |r| r.score()), t))
        .collect();
    ranked.sort_by(|a, b| b.0.cmp(&a.0).then(a.1.number.cmp(&b.1.number)));
    let top_risks = ranked
        .into_iter()
        .take(TOP_RISKS)
        .map(|(_, t)| reference(&agg, t))
        .collect();

    let metas = state.store.list_baselines(tm).await?;
    let skip = metas.len().saturating_sub(TREND_POINTS);
    let mut trend = Vec::new();
    for m in metas.iter().skip(skip) {
        let (_, value) = state.store.get_baseline(tm, m.id).await?;
        let mut snap: SnapshotDto = serde_json::from_value(value).map_err(|e| {
            ApiError::unprocessable(format!("the stored baseline cannot be read: {e}"))
        })?;
        // A baseline is judged as it was taken: a lapsed acceptance is not re-opened on the trend.
        snap.refresh(m.created_at.date_naive());
        let counts = level_counts(
            snap.threats
                .iter()
                .filter(|t| t.effective_status == ThreatStatus::Open)
                .map(|t| t.current_level),
        );
        trend.push(TrendDto {
            label: m.name.clone(),
            baseline_id: Some(m.id),
            at: m.created_at,
            open_by_level: counts,
        });
    }
    trend.push(TrendDto {
        label: "Now".into(),
        baseline_id: None,
        at: Utc::now(),
        open_by_level: open_by_level.clone(),
    });

    let d = debt(&agg, today);
    let count = |s: &str| d.iter().filter(|x| x.state == s).count();
    Ok(Json(ManagementDto {
        open_by_level,
        top_risks,
        trend,
        debt: DebtTotals {
            active: count("active"),
            expiring: count("expiring"),
            expired: count("expired"),
        },
    }))
}
