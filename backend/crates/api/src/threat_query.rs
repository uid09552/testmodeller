//! Filtering, sorting and grouping of a threat model's threats (ADR 0047).
//!
//! The threat list is computed in memory (levels and flags depend on controls, tests and today's
//! date, ADR 0027), so the server filters and sorts the computed rows and then pages them. That
//! is fast enough for 10,000 threats per threat model and keeps one rule set for the table, the
//! groups and the counts.

use std::cmp::Ordering;
use std::collections::{BTreeMap, HashSet};

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use tm_domain::threat::{
    RiskLevel, RiskTreatment, StrideCategory, ThreatFlag, ThreatOrigin, ThreatPriority,
    ThreatStatus,
};

use crate::error::{ApiError, ApiResult};
use crate::paging::{self, PageParams};
use crate::threat_dto::ThreatDto;

/// The token that stands for "not set" in the `level` and `owner` filters and group keys.
pub const NONE: &str = "none";

/// Query parameters of `GET /threat-models/{id}/threats` and its `groups` sibling.
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ThreatQuery {
    pub limit: Option<i64>,
    pub cursor: Option<String>,
    pub offset: Option<i64>,
    pub sort: Option<String>,
    pub q: Option<String>,
    pub status: Option<String>,
    pub category: Option<String>,
    pub origin: Option<String>,
    pub level: Option<String>,
    pub level_view: Option<String>,
    pub target: Option<String>,
    pub flag: Option<String>,
    pub treatment: Option<String>,
    pub priority: Option<String>,
    pub owner: Option<String>,
    /// Only for `groups`: the field to group by.
    pub by: Option<String>,
}

/// A sortable column.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum SortField {
    DisplayId,
    Title,
    Category,
    Status,
    Origin,
    CurrentScore,
    InherentScore,
    Treatment,
    Priority,
    RiskOwner,
    DueDate,
    UpdatedAt,
}

impl SortField {
    fn parse(s: &str) -> Option<Self> {
        Some(match s {
            "displayId" => Self::DisplayId,
            "title" => Self::Title,
            "category" => Self::Category,
            "status" => Self::Status,
            "origin" => Self::Origin,
            "currentScore" => Self::CurrentScore,
            "inherentScore" => Self::InherentScore,
            "treatment" => Self::Treatment,
            "priority" => Self::Priority,
            "riskOwner" => Self::RiskOwner,
            "dueDate" => Self::DueDate,
            "updatedAt" => Self::UpdatedAt,
            _ => return None,
        })
    }

    fn cmp(self, a: &ThreatDto, b: &ThreatDto) -> Ordering {
        match self {
            Self::DisplayId => number(a).cmp(&number(b)),
            Self::Title => a.title.to_lowercase().cmp(&b.title.to_lowercase()),
            Self::Category => rank(&a.category, CATEGORIES).cmp(&rank(&b.category, CATEGORIES)),
            Self::Status => rank(&a.status, STATUSES).cmp(&rank(&b.status, STATUSES)),
            Self::Origin => rank(&a.origin, ORIGINS).cmp(&rank(&b.origin, ORIGINS)),
            Self::CurrentScore => a.current_score.cmp(&b.current_score),
            Self::InherentScore => a.inherent_score.cmp(&b.inherent_score),
            Self::Treatment => rank(&a.treatment, TREATMENTS).cmp(&rank(&b.treatment, TREATMENTS)),
            Self::Priority => prio_rank(a).cmp(&prio_rank(b)),
            Self::RiskOwner => lower(&a.risk_owner).cmp(&lower(&b.risk_owner)),
            Self::DueDate => a.due_date.cmp(&b.due_date),
            Self::UpdatedAt => a.audit.updated_at.cmp(&b.audit.updated_at),
        }
    }
}

const STATUSES: &[&str] = &["candidate", "open", "mitigated", "accepted", "dismissed"];
const CATEGORIES: &[&str] = &[
    "spoofing",
    "tampering",
    "repudiation",
    "information-disclosure",
    "denial-of-service",
    "elevation-of-privilege",
];
const ORIGINS: &[&str] = &["manual", "rule", "ai"];
/// Levels in group order: the most severe first.
const LEVELS: &[&str] = &["critical", "high", "moderate", "low"];
/// Priorities, the highest first; a threat without one sorts last.
const PRIORITIES: &[&str] = &["high", "medium", "low"];
const TREATMENTS: &[&str] = &["undecided", "mitigate", "avoid", "transfer", "accept"];

/// The wire name of an enum value (its serde spelling).
fn wire<T: Serialize>(v: &T) -> String {
    serde_json::to_value(v)
        .ok()
        .and_then(|j| j.as_str().map(str::to_owned))
        .unwrap_or_default()
}

fn rank<T: Serialize>(v: &T, order: &[&str]) -> usize {
    let w = wire(v);
    order.iter().position(|o| *o == w).unwrap_or(order.len())
}

fn prio_rank(t: &ThreatDto) -> usize {
    t.priority
        .as_ref()
        .map_or(PRIORITIES.len(), |p| rank(p, PRIORITIES))
}

fn lower(s: &Option<String>) -> Option<String> {
    s.as_ref().map(|s| s.to_lowercase())
}

/// The number in `THR-12`.
fn number(t: &ThreatDto) -> u64 {
    t.display_id
        .rsplit('-')
        .next()
        .and_then(|n| n.parse().ok())
        .unwrap_or(0)
}

/// Splits a comma-separated list; `None` when the parameter is absent.
fn list(raw: &Option<String>) -> Option<Vec<String>> {
    raw.as_ref().map(|s| {
        s.split(',')
            .map(|v| v.trim().to_owned())
            .filter(|v| !v.is_empty())
            .collect()
    })
}

/// Parses a list of enum values by their wire names.
fn enums<T: DeserializeOwned>(raw: &Option<String>, name: &str) -> ApiResult<Option<Vec<T>>> {
    list(raw)
        .map(|vs| {
            vs.iter()
                .map(|v| {
                    serde_json::from_value(serde_json::Value::String(v.clone())).map_err(|_| {
                        ApiError::bad_request(format!("{name}: '{v}' is not a valid value"))
                    })
                })
                .collect()
        })
        .transpose()
}

/// Which rating the `level` filter and the level groups read.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum LevelView {
    Current,
    Inherent,
}

/// A parsed, checked query.
#[derive(Debug)]
pub struct ThreatFilter {
    q: Option<String>,
    status: Option<Vec<ThreatStatus>>,
    category: Option<Vec<StrideCategory>>,
    origin: Option<Vec<ThreatOrigin>>,
    /// `None` inside the list means "not assessed".
    level: Option<Vec<Option<RiskLevel>>>,
    level_view: LevelView,
    target: Option<HashSet<Uuid>>,
    flag: Option<Vec<ThreatFlag>>,
    treatment: Option<Vec<RiskTreatment>>,
    priority: Option<Vec<ThreatPriority>>,
    /// `None` inside the list means "no owner".
    owner: Option<Vec<Option<String>>>,
    sort: Vec<(SortField, bool)>,
}

impl ThreatFilter {
    /// Parses the query. `known_targets` are the components and flows of the threat model: a
    /// target id that is not one of them is refused as not found, so an id of another tenant
    /// never matches anything (AGENTS.md rule 10).
    pub fn parse(q: &ThreatQuery, known_targets: &HashSet<Uuid>) -> ApiResult<Self> {
        let level = list(&q.level)
            .map(|vs| {
                vs.iter()
                    .map(|v| {
                        if v == NONE {
                            Ok(None)
                        } else {
                            serde_json::from_value(serde_json::Value::String(v.clone()))
                                .map(Some)
                                .map_err(|_| {
                                    ApiError::bad_request(format!(
                                        "level: '{v}' is not a valid value"
                                    ))
                                })
                        }
                    })
                    .collect::<ApiResult<Vec<_>>>()
            })
            .transpose()?;
        let level_view = match q.level_view.as_deref() {
            None | Some("current") => LevelView::Current,
            Some("inherent") => LevelView::Inherent,
            Some(v) => {
                return Err(ApiError::bad_request(format!(
                    "levelView: '{v}' is not current or inherent"
                )))
            }
        };
        let target = list(&q.target)
            .map(|vs| {
                vs.iter()
                    .map(|v| {
                        let id = Uuid::parse_str(v).map_err(|_| {
                            ApiError::bad_request(format!("target: '{v}' is not an id"))
                        })?;
                        if !known_targets.contains(&id) {
                            return Err(ApiError::new(
                                axum::http::StatusCode::NOT_FOUND,
                                "target not found",
                            ));
                        }
                        Ok(id)
                    })
                    .collect::<ApiResult<HashSet<_>>>()
            })
            .transpose()?;
        let owner =
            list(&q.owner).map(|vs| vs.into_iter().map(|v| (v != NONE).then_some(v)).collect());
        let mut sort = Vec::new();
        for part in list(&q.sort).unwrap_or_default() {
            let (field, dir) = part.split_once(':').unwrap_or((part.as_str(), "asc"));
            let field = SortField::parse(field)
                .ok_or_else(|| ApiError::bad_request(format!("sort: '{field}' is not sortable")))?;
            let desc = match dir {
                "asc" => false,
                "desc" => true,
                _ => {
                    return Err(ApiError::bad_request(format!(
                        "sort: '{dir}' is not asc or desc"
                    )))
                }
            };
            sort.push((field, desc));
        }
        Ok(Self {
            q: q.q
                .as_ref()
                .map(|s| s.trim().to_lowercase())
                .filter(|s| !s.is_empty()),
            status: enums(&q.status, "status")?,
            category: enums(&q.category, "category")?,
            origin: enums(&q.origin, "origin")?,
            level,
            level_view,
            target,
            flag: enums(&q.flag, "flag")?,
            treatment: enums(&q.treatment, "treatment")?,
            priority: enums(&q.priority, "priority")?,
            owner,
            sort,
        })
    }

    fn level_of(&self, t: &ThreatDto) -> Option<RiskLevel> {
        match self.level_view {
            LevelView::Current => t.current_level,
            LevelView::Inherent => t.inherent_level,
        }
    }

    /// Whether a threat passes every filter.
    pub fn matches(&self, t: &ThreatDto) -> bool {
        fn any<T: PartialEq>(f: &Option<Vec<T>>, v: &T) -> bool {
            f.as_ref().is_none_or(|vs| vs.contains(v))
        }
        any(&self.status, &t.status)
            && any(&self.category, &t.category)
            && any(&self.origin, &t.origin)
            && any(&self.level, &self.level_of(t))
            && any(&self.treatment, &t.treatment)
            && self
                .priority
                .as_ref()
                .is_none_or(|ps| t.priority.is_some_and(|p| ps.contains(&p)))
            && any(&self.owner, &t.risk_owner)
            && self
                .target
                .as_ref()
                .is_none_or(|ids| t.targets.iter().any(|x| ids.contains(&x.id)))
            && self
                .flag
                .as_ref()
                .is_none_or(|fs| t.flags.iter().any(|f| fs.contains(f)))
            && self.q.as_ref().is_none_or(|q| {
                t.display_id.to_lowercase().contains(q)
                    || t.title.to_lowercase().contains(q)
                    || t.scenario
                        .as_ref()
                        .is_some_and(|s| s.to_lowercase().contains(q))
            })
    }

    /// Sorts by the requested columns, then by number, so the order is stable.
    /// Missing values sort first ascending and last descending.
    pub fn sort(&self, rows: &mut [ThreatDto]) {
        rows.sort_by(|a, b| {
            for (field, desc) in &self.sort {
                let o = field.cmp(a, b);
                let o = if *desc { o.reverse() } else { o };
                if o != Ordering::Equal {
                    return o;
                }
            }
            number(a).cmp(&number(b))
        });
    }
}

/// `ThreatPage`: a page of matching threats and how many match.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ThreatPageDto {
    pub items: Vec<ThreatDto>,
    pub next_cursor: Option<String>,
    pub total: usize,
}

/// Filters, sorts and pages computed threats.
pub fn page(rows: Vec<ThreatDto>, q: &ThreatQuery, f: &ThreatFilter) -> ApiResult<ThreatPageDto> {
    let mut rows: Vec<ThreatDto> = rows.into_iter().filter(|t| f.matches(t)).collect();
    f.sort(&mut rows);
    let cursor = match (q.offset, &q.cursor) {
        (Some(_), Some(_)) => {
            return Err(ApiError::bad_request(
                "give either offset or cursor, not both",
            ))
        }
        (Some(o), None) if o < 0 => {
            return Err(ApiError::bad_request("offset must not be negative"))
        }
        (Some(o), None) => Some(paging::cursor_at(o as usize)),
        (None, c) => c.clone(),
    };
    let total = rows.len();
    let p = paging::page(
        &rows,
        &PageParams {
            limit: q.limit,
            cursor,
        },
        Clone::clone,
    )?;
    Ok(ThreatPageDto {
        items: p.items,
        next_cursor: p.next_cursor,
        total,
    })
}

/// A group of threats.
#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ThreatGroupDto {
    /// The value to pass as the filter of the grouped field to load the group's threats;
    /// `none` for "not set".
    pub key: String,
    pub label: String,
    pub count: usize,
}

/// `ThreatGroups`.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ThreatGroupsDto {
    pub by: String,
    pub total: usize,
    pub groups: Vec<ThreatGroupDto>,
}

/// How a group key is read from a threat.
type KeyFn = Box<dyn Fn(&ThreatDto) -> String>;

/// A readable label for a key: `information-disclosure` → `Information disclosure`.
fn label_of(key: &str) -> String {
    if key == NONE {
        return "Not set".into();
    }
    let s = key.replace('-', " ");
    let mut c = s.chars();
    c.next()
        .map(|f| f.to_uppercase().collect::<String>() + c.as_str())
        .unwrap_or_default()
}

/// Counts the matching threats per value of `by`, in a fixed order (enum order, the most
/// severe level first, owners alphabetically, "not set" last).
pub fn groups(rows: &[ThreatDto], q: &ThreatQuery, f: &ThreatFilter) -> ApiResult<ThreatGroupsDto> {
    let by =
        q.by.as_deref()
            .ok_or_else(|| ApiError::bad_request("by is required"))?;
    let (order, key): (Option<&[&str]>, KeyFn) = match by {
        "status" => (Some(STATUSES), Box::new(|t| wire(&t.status))),
        "category" => (Some(CATEGORIES), Box::new(|t| wire(&t.category))),
        "origin" => (Some(ORIGINS), Box::new(|t| wire(&t.origin))),
        "currentLevel" => (
            Some(LEVELS),
            Box::new(|t| t.current_level.map(|l| wire(&l)).unwrap_or(NONE.into())),
        ),
        "inherentLevel" => (
            Some(LEVELS),
            Box::new(|t| t.inherent_level.map(|l| wire(&l)).unwrap_or(NONE.into())),
        ),
        "treatment" => (Some(TREATMENTS), Box::new(|t| wire(&t.treatment))),
        "priority" => (
            Some(PRIORITIES),
            Box::new(|t| t.priority.map(|p| wire(&p)).unwrap_or(NONE.into())),
        ),
        "owner" => (
            None,
            Box::new(|t| t.risk_owner.clone().unwrap_or(NONE.into())),
        ),
        other => {
            return Err(ApiError::bad_request(format!(
                "by: '{other}' is not a field threats can be grouped by"
            )))
        }
    };
    let mut counts: BTreeMap<String, usize> = BTreeMap::new();
    let mut total = 0;
    for t in rows.iter().filter(|t| f.matches(t)) {
        *counts.entry(key(t)).or_default() += 1;
        total += 1;
    }
    let mut groups: Vec<ThreatGroupDto> = counts
        .into_iter()
        .map(|(key, count)| ThreatGroupDto {
            label: if by == "owner" && key != NONE {
                key.clone()
            } else {
                label_of(&key)
            },
            key,
            count,
        })
        .collect();
    let pos = |k: &str| -> (bool, usize, String) {
        let none = k == NONE;
        let i = order
            .and_then(|o| o.iter().position(|x| *x == k))
            .unwrap_or(usize::MAX);
        (none, i, k.to_lowercase())
    };
    groups.sort_by_key(|g| pos(&g.key));
    Ok(ThreatGroupsDto {
        by: by.to_owned(),
        total,
        groups,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn labels_read_as_sentences() {
        assert_eq!(label_of("information-disclosure"), "Information disclosure");
        assert_eq!(label_of(NONE), "Not set");
    }

    #[test]
    fn bad_parameters_are_refused() {
        let known = HashSet::new();
        for q in [
            ThreatQuery {
                status: Some("nope".into()),
                ..Default::default()
            },
            ThreatQuery {
                sort: Some("title:sideways".into()),
                ..Default::default()
            },
            ThreatQuery {
                sort: Some("scenario".into()),
                ..Default::default()
            },
            ThreatQuery {
                level_view: Some("residual".into()),
                ..Default::default()
            },
            ThreatQuery {
                target: Some("x".into()),
                ..Default::default()
            },
        ] {
            assert!(ThreatFilter::parse(&q, &known).is_err(), "{q:?}");
        }
        let unknown = ThreatQuery {
            target: Some(Uuid::new_v4().to_string()),
            ..Default::default()
        };
        let err = ThreatFilter::parse(&unknown, &known).unwrap_err();
        assert_eq!(err.status, axum::http::StatusCode::NOT_FOUND);
    }
}
