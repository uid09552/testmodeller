//! What needs a user's attention (ADR 0081): computed from the data, tenant-scoped; only the read state is stored.

use chrono::NaiveDate;
use sqlx::Row;
use uuid::Uuid;

use crate::{Result, Store};

/// Most items of one kind that are read.
const LIMIT: i64 = 200;

/// A threat whose acceptance has run out or runs out soon.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExpiringAcceptance {
    pub threat_id: Uuid,
    pub threat_model_id: Uuid,
    pub project_id: Uuid,
    pub project_name: String,
    pub title: String,
    pub owner: Option<String>,
    pub expires: NaiveDate,
}

/// A DR action item past its due date and not done.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OverdueAction {
    pub item_id: Uuid,
    pub project_id: Uuid,
    pub project_name: String,
    pub title: String,
    pub owner: Option<String>,
    pub due: NaiveDate,
}

/// Proposals of a project waiting for a decision.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WaitingProposals {
    pub project_id: Uuid,
    pub project_name: String,
    pub count: i64,
}

impl Store {
    /// Accepted threats of `tenant` whose acceptance ends on or before `until`, soonest first.
    pub async fn expiring_acceptances(
        &self,
        tenant: &str,
        until: NaiveDate,
    ) -> Result<Vec<ExpiringAcceptance>> {
        let rows = sqlx::query(
            "SELECT th.id, th.threat_model_id, p.id AS project_id, p.name AS project_name, th.title,
                    th.risk_owner, th.acceptance_expires
             FROM tm_threats th
             JOIN threat_models tm ON tm.id = th.threat_model_id
             JOIN projects p ON p.id = tm.project_id
             WHERE p.tenant_id = $1 AND th.status = 'accepted'
               AND th.acceptance_expires IS NOT NULL AND th.acceptance_expires <= $2
             ORDER BY th.acceptance_expires, th.id LIMIT $3",
        )
        .bind(tenant)
        .bind(until)
        .bind(LIMIT)
        .fetch_all(&self.pool)
        .await?;
        rows.iter()
            .map(|r| {
                Ok(ExpiringAcceptance {
                    threat_id: r.try_get("id")?,
                    threat_model_id: r.try_get("threat_model_id")?,
                    project_id: r.try_get("project_id")?,
                    project_name: r.try_get("project_name")?,
                    title: r.try_get("title")?,
                    owner: r.try_get("risk_owner")?,
                    expires: r.try_get("acceptance_expires")?,
                })
            })
            .collect::<std::result::Result<_, sqlx::Error>>()
            .map_err(Into::into)
    }

    /// Open DR action items of `tenant` due before `today`, most overdue first.
    pub async fn overdue_dr_actions(
        &self,
        tenant: &str,
        today: NaiveDate,
    ) -> Result<Vec<OverdueAction>> {
        let rows = sqlx::query(
            "SELECT i.id, p.id AS project_id, p.name AS project_name, i.data->>'title' AS title,
                    NULLIF(i.data->>'owner', '') AS owner, (i.data->>'dueDate')::date AS due
             FROM dr_items i JOIN projects p ON p.id = i.service_id
             WHERE p.tenant_id = $1 AND i.kind = 'action_item'
               AND COALESCE(i.data->>'status', 'open') <> 'done'
               AND NULLIF(i.data->>'dueDate', '') IS NOT NULL
               AND (i.data->>'dueDate')::date < $2
             ORDER BY due, i.id LIMIT $3",
        )
        .bind(tenant)
        .bind(today)
        .bind(LIMIT)
        .fetch_all(&self.pool)
        .await?;
        rows.iter()
            .map(|r| {
                Ok(OverdueAction {
                    item_id: r.try_get("id")?,
                    project_id: r.try_get("project_id")?,
                    project_name: r.try_get("project_name")?,
                    title: r.try_get::<Option<String>, _>("title")?.unwrap_or_default(),
                    owner: r.try_get("owner")?,
                    due: r.try_get("due")?,
                })
            })
            .collect::<std::result::Result<_, sqlx::Error>>()
            .map_err(Into::into)
    }

    /// Projects of `tenant` with pending proposals (test model and threat model), with the counts.
    pub async fn waiting_proposals(&self, tenant: &str) -> Result<Vec<WaitingProposals>> {
        let rows = sqlx::query(
            "SELECT p.id, p.name, count(*) AS n FROM (
                 SELECT project_id FROM proposals WHERE status = 'pending'
                 UNION ALL
                 SELECT tm.project_id FROM tm_proposals tp JOIN threat_models tm ON tm.id = tp.threat_model_id
                 WHERE tp.status = 'pending'
             ) q JOIN projects p ON p.id = q.project_id
             WHERE p.tenant_id = $1 GROUP BY p.id, p.name ORDER BY p.name, p.id LIMIT $2",
        )
        .bind(tenant)
        .bind(LIMIT)
        .fetch_all(&self.pool)
        .await?;
        rows.iter()
            .map(|r| {
                Ok(WaitingProposals {
                    project_id: r.try_get("id")?,
                    project_name: r.try_get("name")?,
                    count: r.try_get("n")?,
                })
            })
            .collect::<std::result::Result<_, sqlx::Error>>()
            .map_err(Into::into)
    }

    /// Counts per project, over all tenants, of acceptances ending by `until` and of overdue DR actions before
    /// `today`; projects with neither are left out. For the daily reminder, which sends ids and counts only.
    pub async fn reminder_counts(
        &self,
        today: NaiveDate,
        until: NaiveDate,
    ) -> Result<Vec<(Uuid, i64, i64)>> {
        let rows = sqlx::query(
            "SELECT project_id, sum(expiring)::bigint AS expiring, sum(overdue)::bigint AS overdue FROM (
                 SELECT tm.project_id, 1 AS expiring, 0 AS overdue
                 FROM tm_threats th JOIN threat_models tm ON tm.id = th.threat_model_id
                 WHERE th.status = 'accepted' AND th.acceptance_expires IS NOT NULL AND th.acceptance_expires <= $2
                 UNION ALL
                 SELECT i.service_id, 0, 1 FROM dr_items i
                 WHERE i.kind = 'action_item' AND COALESCE(i.data->>'status', 'open') <> 'done'
                   AND NULLIF(i.data->>'dueDate', '') IS NOT NULL AND (i.data->>'dueDate')::date < $1
             ) q GROUP BY project_id ORDER BY project_id",
        )
        .bind(today)
        .bind(until)
        .fetch_all(&self.pool)
        .await?;
        rows.iter()
            .map(|r| {
                Ok((
                    r.try_get("project_id")?,
                    r.try_get("expiring")?,
                    r.try_get("overdue")?,
                ))
            })
            .collect::<std::result::Result<_, sqlx::Error>>()
            .map_err(Into::into)
    }

    /// Which of `keys` the user has read.
    pub async fn read_notification_keys(&self, tenant: &str, user: &str) -> Result<Vec<String>> {
        Ok(sqlx::query_scalar(
            "SELECT item_key FROM notification_reads WHERE tenant_id = $1 AND user_sub = $2",
        )
        .bind(tenant)
        .bind(user)
        .fetch_all(&self.pool)
        .await?)
    }

    /// Marks `keys` read for the user; reads older than half a year are dropped.
    pub async fn mark_notifications_read(
        &self,
        tenant: &str,
        user: &str,
        keys: &[String],
    ) -> Result<()> {
        let mut tx = self.pool.begin().await?;
        sqlx::query(
            "INSERT INTO notification_reads (tenant_id, user_sub, item_key)
             SELECT $1, $2, k FROM unnest($3::text[]) AS k ON CONFLICT DO NOTHING",
        )
        .bind(tenant)
        .bind(user)
        .bind(keys)
        .execute(&mut *tx)
        .await?;
        sqlx::query("DELETE FROM notification_reads WHERE read_at < now() - interval '180 days'")
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(())
    }

    /// Whether this is the first reminder run of the project today (and records it).
    pub async fn claim_reminder_day(&self, project_id: Uuid, day: NaiveDate) -> Result<bool> {
        let done = sqlx::query(
            "INSERT INTO reminder_runs (project_id, day) VALUES ($1, $2) ON CONFLICT DO NOTHING",
        )
        .bind(project_id)
        .bind(day)
        .execute(&self.pool)
        .await?;
        sqlx::query("DELETE FROM reminder_runs WHERE day < $1 - 30")
            .bind(day)
            .execute(&self.pool)
            .await?;
        Ok(done.rows_affected() == 1)
    }
}
