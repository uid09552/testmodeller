//! The notifications centre of the signed-in user (ADR 0081): `/me/notifications`.
//!
//! What needs attention is computed from the data of the caller's tenant each time it is asked for, so the counts
//! are live; only which items the user has read is stored. The paths are the caller's own account, so every role may
//! read and mark. The daily reminder queues a `reminder.due` webhook event with ids and counts only.

use std::collections::HashSet;

use axum::extract::State;
use axum::Json;
use chrono::{Days, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::auth::Identity;
use crate::error::{ApiError, ApiResult};
use crate::extract::{ApiJson, ApiQuery};
use crate::webhooks;
use crate::AppState;

/// Days ahead in which an acceptance counts as expiring.
pub const WARN_DAYS: u64 = 30;
/// Most items in an answer; `unread` and `total` count everything.
const MAX_ITEMS: usize = 100;

/// One thing that needs attention.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NotificationDto {
    /// Stable for the thing and its date, so a changed date is new.
    key: String,
    /// `acceptance_expiring`, `dr_action_overdue` or `proposals_waiting`.
    kind: &'static str,
    project_id: Uuid,
    project_name: String,
    /// The threat, the action item or (for proposals) the project.
    ref_id: Uuid,
    /// Threat model of an acceptance, for the link.
    #[serde(skip_serializing_if = "Option::is_none")]
    threat_model_id: Option<Uuid>,
    title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    owner: Option<String>,
    /// When an acceptance ends, or the action was due.
    #[serde(skip_serializing_if = "Option::is_none")]
    date: Option<NaiveDate>,
    /// Proposals waiting.
    #[serde(skip_serializing_if = "Option::is_none")]
    count: Option<i64>,
    read: bool,
}

/// The answer.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NotificationsDto {
    unread: usize,
    total: usize,
    items: Vec<NotificationDto>,
}

/// Query of the list.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ListQuery {
    /// Only items whose owner is the caller.
    #[serde(default)]
    mine: bool,
}

fn user(identity: &Identity) -> String {
    identity
        .subject
        .clone()
        .unwrap_or_else(|| "anonymous".to_owned())
}

/// Everything that needs attention in `identity`'s tenant, with the read state of the user.
async fn collect(
    state: &AppState,
    identity: &Identity,
    mine: bool,
) -> ApiResult<Vec<NotificationDto>> {
    let today = Utc::now().date_naive();
    let until = today
        .checked_add_days(Days::new(WARN_DAYS))
        .unwrap_or(today);
    let me = user(identity).to_lowercase();
    let owned = |owner: &Option<String>| {
        !mine
            || owner
                .as_deref()
                .is_some_and(|o| o.trim().to_lowercase() == me)
    };
    let read: HashSet<String> = state
        .store
        .read_notification_keys(&identity.tenant, &user(identity))
        .await?
        .into_iter()
        .collect();
    let mut out = Vec::new();
    for a in state
        .store
        .expiring_acceptances(&identity.tenant, until)
        .await?
    {
        if !owned(&a.owner) {
            continue;
        }
        let key = format!("acceptance:{}:{}", a.threat_id, a.expires);
        out.push(NotificationDto {
            read: read.contains(&key),
            key,
            kind: "acceptance_expiring",
            project_id: a.project_id,
            project_name: a.project_name,
            ref_id: a.threat_id,
            threat_model_id: Some(a.threat_model_id),
            title: a.title,
            owner: a.owner,
            date: Some(a.expires),
            count: None,
        });
    }
    for a in state
        .store
        .overdue_dr_actions(&identity.tenant, today)
        .await?
    {
        if !owned(&a.owner) {
            continue;
        }
        let key = format!("action:{}:{}", a.item_id, a.due);
        out.push(NotificationDto {
            read: read.contains(&key),
            key,
            kind: "dr_action_overdue",
            project_id: a.project_id,
            project_name: a.project_name,
            ref_id: a.item_id,
            threat_model_id: None,
            title: a.title,
            owner: a.owner,
            date: Some(a.due),
            count: None,
        });
    }
    if !mine {
        for p in state.store.waiting_proposals(&identity.tenant).await? {
            let key = format!("proposals:{}:{}", p.project_id, p.count);
            out.push(NotificationDto {
                read: read.contains(&key),
                key,
                kind: "proposals_waiting",
                project_id: p.project_id,
                project_name: p.project_name,
                ref_id: p.project_id,
                threat_model_id: None,
                title: format!("{} proposals wait for a decision", p.count),
                owner: None,
                date: None,
                count: Some(p.count),
            });
        }
    }
    // Unread first, then as collected (soonest date first).
    out.sort_by_key(|n| n.read);
    Ok(out)
}

/// `GET /me/notifications?mine=`
pub async fn list(
    State(state): State<AppState>,
    identity: Identity,
    ApiQuery(q): ApiQuery<ListQuery>,
) -> ApiResult<Json<NotificationsDto>> {
    let mut items = collect(&state, &identity, q.mine).await?;
    let (total, unread) = (items.len(), items.iter().filter(|n| !n.read).count());
    items.truncate(MAX_ITEMS);
    Ok(Json(NotificationsDto {
        unread,
        total,
        items,
    }))
}

/// Body of the mark.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct MarkInput {
    #[serde(default)]
    keys: Vec<String>,
    #[serde(default)]
    all: bool,
}

/// `POST /me/notifications/read`: marks the given keys, or everything, as read.
pub async fn mark_read(
    State(state): State<AppState>,
    identity: Identity,
    ApiJson(input): ApiJson<MarkInput>,
) -> ApiResult<Json<NotificationsDto>> {
    if input.keys.len() > 200 || input.keys.iter().any(|k| k.is_empty() || k.len() > 100) {
        return Err(ApiError::unprocessable(
            "give at most 200 keys of at most 100 characters",
        ));
    }
    let keys = if input.all {
        collect(&state, &identity, false)
            .await?
            .into_iter()
            .map(|n| n.key)
            .collect()
    } else {
        input.keys
    };
    state
        .store
        .mark_notifications_read(&identity.tenant, &user(&identity), &keys)
        .await?;
    list(State(state), identity, ApiQuery(ListQuery { mine: false })).await
}

/// Queues `reminder.due` for every project that has something due and was not reminded today (ids and counts only).
pub async fn remind(state: &AppState) -> usize {
    let today = Utc::now().date_naive();
    let until = today
        .checked_add_days(Days::new(WARN_DAYS))
        .unwrap_or(today);
    let Ok(counts) = state.store.reminder_counts(today, until).await else {
        tracing::error!("cannot read the reminders");
        return 0;
    };
    let mut sent = 0;
    for (project, expiring, overdue) in counts {
        match state.store.claim_reminder_day(project, today).await {
            Ok(true) => {
                webhooks::queue(
                    state,
                    project,
                    "reminder.due",
                    serde_json::json!({ "expiringAcceptances": expiring, "overdueActions": overdue }),
                )
                .await;
                sent += 1;
            }
            Ok(false) => {}
            Err(e) => tracing::error!(error = %e, "cannot record a reminder"),
        }
    }
    sent
}

/// Checks hourly; each project is reminded once a day.
pub fn spawn_worker(state: AppState) {
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(std::time::Duration::from_secs(3600));
        loop {
            tick.tick().await;
            remind(&state).await;
        }
    });
}
