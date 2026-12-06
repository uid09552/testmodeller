//! Issue tracker connection of a project and its tickets (ADR 0048).
//!
//! The secret arrives sealed (nonce and ciphertext); this module never sees it in clear. A ticket
//! belongs to exactly one threat or control of the project's threat model and is deleted with it.

use chrono::{DateTime, Utc};
use sqlx::postgres::PgRow;
use sqlx::Row;
use uuid::Uuid;

use crate::webhooks::SealedSecret;
use crate::{Result, StorageError, Store};

/// A stored connection, without its secret.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TrackerConnection {
    pub project_id: Uuid,
    /// `jira-cloud`, `jira-server` or `azure-devops`.
    pub provider: String,
    pub base_url: String,
    /// Jira project key, or Azure DevOps project name.
    pub project_key: String,
    /// Jira issue type or Azure DevOps work item type.
    pub issue_type: String,
    /// Account e-mail (Jira Cloud only).
    pub username: Option<String>,
    /// Status names that count as done, for providers without a status category.
    pub done_states: Vec<String>,
    pub enabled: bool,
    pub hook_hash: String,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

/// Fields of a connection that a client sets.
#[derive(Debug, Clone)]
pub struct TrackerFields {
    pub provider: String,
    pub base_url: String,
    pub project_key: String,
    pub issue_type: String,
    pub username: Option<String>,
    pub done_states: Vec<String>,
    pub enabled: bool,
}

/// What a ticket belongs to.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TicketTarget {
    Threat(Uuid),
    Control(Uuid),
}

/// A ticket created from a threat or a control.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TrackerTicket {
    pub id: Uuid,
    pub project_id: Uuid,
    pub threat_id: Option<Uuid>,
    pub control_id: Option<Uuid>,
    /// Jira key (`SEC-12`) or Azure DevOps work item id (`1234`).
    pub external_id: String,
    pub url: String,
    pub status: String,
    pub done: bool,
    pub last_synced_at: Option<DateTime<Utc>>,
    pub last_error: Option<String>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

/// What a new ticket records.
#[derive(Debug, Clone)]
pub struct NewTicket<'a> {
    pub target: TicketTarget,
    pub external_id: &'a str,
    pub url: &'a str,
    pub status: &'a str,
    pub done: bool,
    pub created_by: Option<&'a str>,
}

fn connection(row: &PgRow) -> std::result::Result<TrackerConnection, sqlx::Error> {
    Ok(TrackerConnection {
        project_id: row.try_get("project_id")?,
        provider: row.try_get("provider")?,
        base_url: row.try_get("base_url")?,
        project_key: row.try_get("project_key")?,
        issue_type: row.try_get("issue_type")?,
        username: row.try_get("username")?,
        done_states: row.try_get("done_states")?,
        enabled: row.try_get("enabled")?,
        hook_hash: row.try_get("hook_hash")?,
        created_at: row.try_get("created_at")?,
        updated_at: row.try_get("updated_at")?,
    })
}

fn ticket(row: &PgRow) -> std::result::Result<TrackerTicket, sqlx::Error> {
    Ok(TrackerTicket {
        id: row.try_get("id")?,
        project_id: row.try_get("project_id")?,
        threat_id: row.try_get("threat_id")?,
        control_id: row.try_get("control_id")?,
        external_id: row.try_get("external_id")?,
        url: row.try_get("url")?,
        status: row.try_get("status")?,
        done: row.try_get("done")?,
        last_synced_at: row.try_get("last_synced_at")?,
        last_error: row.try_get("last_error")?,
        created_at: row.try_get("created_at")?,
        updated_at: row.try_get("updated_at")?,
    })
}

impl Store {
    /// The connection of a project, if it has one.
    pub async fn get_tracker(&self, project_id: Uuid) -> Result<Option<TrackerConnection>> {
        self.get_project(project_id).await?;
        let row = sqlx::query("SELECT * FROM tracker_connections WHERE project_id = $1")
            .bind(project_id)
            .fetch_optional(&self.pool)
            .await?;
        Ok(row.as_ref().map(connection).transpose()?)
    }

    /// The sealed secret of a project's connection.
    pub async fn tracker_secret(&self, project_id: Uuid) -> Result<SealedSecret> {
        let row = sqlx::query(
            "SELECT secret_nonce, secret_ciphertext FROM tracker_connections WHERE project_id = $1",
        )
        .bind(project_id)
        .fetch_optional(&self.pool)
        .await?
        .ok_or(StorageError::NotFound("tracker connection"))?;
        Ok((
            row.try_get("secret_nonce")?,
            row.try_get("secret_ciphertext")?,
        ))
    }

    /// Creates or replaces the connection. A `None` secret keeps the stored one (and then a
    /// connection must exist); a `None` hook hash keeps the stored hash.
    pub async fn save_tracker(
        &self,
        project_id: Uuid,
        f: &TrackerFields,
        secret: Option<&SealedSecret>,
        hook_hash: Option<&str>,
        created_by: Option<&str>,
    ) -> Result<TrackerConnection> {
        self.get_project(project_id).await?;
        let row = match (secret, hook_hash) {
            (Some(s), Some(h)) => {
                sqlx::query(
                    "INSERT INTO tracker_connections (project_id, provider, base_url, project_key,
                         issue_type, username, done_states, enabled, secret_nonce,
                         secret_ciphertext, hook_hash, created_by)
                     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
                     ON CONFLICT (project_id) DO UPDATE SET provider = $2, base_url = $3,
                         project_key = $4, issue_type = $5, username = $6, done_states = $7,
                         enabled = $8, secret_nonce = $9, secret_ciphertext = $10, updated_at = now()
                     RETURNING *",
                )
                .bind(project_id)
                .bind(&f.provider)
                .bind(&f.base_url)
                .bind(&f.project_key)
                .bind(&f.issue_type)
                .bind(&f.username)
                .bind(&f.done_states)
                .bind(f.enabled)
                .bind(&s.0)
                .bind(&s.1)
                .bind(h)
                .bind(created_by)
                .fetch_one(&self.pool)
                .await?
            }
            _ => sqlx::query(
                "UPDATE tracker_connections SET provider = $2, base_url = $3, project_key = $4,
                     issue_type = $5, username = $6, done_states = $7, enabled = $8,
                     updated_at = now()
                 WHERE project_id = $1 RETURNING *",
            )
            .bind(project_id)
            .bind(&f.provider)
            .bind(&f.base_url)
            .bind(&f.project_key)
            .bind(&f.issue_type)
            .bind(&f.username)
            .bind(&f.done_states)
            .bind(f.enabled)
            .fetch_optional(&self.pool)
            .await?
            .ok_or(StorageError::NotFound("tracker connection"))?,
        };
        Ok(connection(&row)?)
    }

    /// Replaces the hook token hash of a connection.
    pub async fn rotate_tracker_hook(
        &self,
        project_id: Uuid,
        hook_hash: &str,
    ) -> Result<TrackerConnection> {
        let row = sqlx::query(
            "UPDATE tracker_connections SET hook_hash = $2, updated_at = now()
             WHERE project_id = $1 RETURNING *",
        )
        .bind(project_id)
        .bind(hook_hash)
        .fetch_optional(&self.pool)
        .await?
        .ok_or(StorageError::NotFound("tracker connection"))?;
        Ok(connection(&row)?)
    }

    /// Removes the connection; tickets stay as links.
    pub async fn delete_tracker(&self, project_id: Uuid) -> Result<()> {
        let done = sqlx::query("DELETE FROM tracker_connections WHERE project_id = $1")
            .bind(project_id)
            .execute(&self.pool)
            .await?;
        if done.rows_affected() == 0 {
            return Err(StorageError::NotFound("tracker connection"));
        }
        Ok(())
    }

    /// Every enabled connection, for the sync worker.
    pub async fn enabled_trackers(&self) -> Result<Vec<TrackerConnection>> {
        let rows = sqlx::query("SELECT * FROM tracker_connections WHERE enabled")
            .fetch_all(&self.pool)
            .await?;
        Ok(rows
            .iter()
            .map(connection)
            .collect::<std::result::Result<_, _>>()?)
    }

    /// The tickets of a project, oldest first.
    pub async fn list_tickets(&self, project_id: Uuid) -> Result<Vec<TrackerTicket>> {
        self.get_project(project_id).await?;
        let rows = sqlx::query(
            "SELECT * FROM tracker_tickets WHERE project_id = $1 ORDER BY created_at, id",
        )
        .bind(project_id)
        .fetch_all(&self.pool)
        .await?;
        Ok(rows
            .iter()
            .map(ticket)
            .collect::<std::result::Result<_, _>>()?)
    }

    /// One ticket of `project_id`.
    pub async fn get_ticket(&self, project_id: Uuid, id: Uuid) -> Result<TrackerTicket> {
        let row = sqlx::query("SELECT * FROM tracker_tickets WHERE id = $1 AND project_id = $2")
            .bind(id)
            .bind(project_id)
            .fetch_optional(&self.pool)
            .await?
            .ok_or(StorageError::NotFound("ticket"))?;
        Ok(ticket(&row)?)
    }

    /// Creates the ticket of a threat or control of the project's threat model. A target of
    /// another project is not found; a target that has a ticket already is a conflict.
    pub async fn create_ticket(
        &self,
        project_id: Uuid,
        new: &NewTicket<'_>,
    ) -> Result<TrackerTicket> {
        let target = new.target;
        let (table, label, id) = match target {
            TicketTarget::Threat(id) => ("tm_threats", "threat", id),
            TicketTarget::Control(id) => ("tm_controls", "control", id),
        };
        let owned: bool = sqlx::query_scalar(&format!(
            "SELECT EXISTS (SELECT 1 FROM {table} t JOIN threat_models m ON m.id = t.threat_model_id
              WHERE t.id = $1 AND m.project_id = $2)"
        ))
        .bind(id)
        .bind(project_id)
        .fetch_one(&self.pool)
        .await?;
        if !owned {
            return Err(StorageError::NotFound(label));
        }
        let (threat, control) = match target {
            TicketTarget::Threat(id) => (Some(id), None),
            TicketTarget::Control(id) => (None, Some(id)),
        };
        let result = sqlx::query(
            "INSERT INTO tracker_tickets (id, project_id, threat_id, control_id, external_id, url,
                 status, done, last_synced_at, created_by)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8, now(), $9) RETURNING *",
        )
        .bind(Uuid::new_v4())
        .bind(project_id)
        .bind(threat)
        .bind(control)
        .bind(new.external_id)
        .bind(new.url)
        .bind(new.status)
        .bind(new.done)
        .bind(new.created_by)
        .fetch_one(&self.pool)
        .await;
        match result {
            Ok(row) => Ok(ticket(&row)?),
            Err(sqlx::Error::Database(e)) if e.is_unique_violation() => Err(
                StorageError::Conflict(format!("this {label} already has a ticket")),
            ),
            Err(e) => Err(e.into()),
        }
    }

    /// Records the result of a sync: the status, or the error when the tracker could not be asked.
    pub async fn record_ticket_sync(
        &self,
        id: Uuid,
        status: Option<(&str, bool)>,
        error: Option<&str>,
    ) -> Result<()> {
        sqlx::query(
            "UPDATE tracker_tickets SET status = COALESCE($2, status), done = COALESCE($3, done),
                 last_error = $4, last_synced_at = now(), updated_at = now() WHERE id = $1",
        )
        .bind(id)
        .bind(status.map(|s| s.0))
        .bind(status.map(|s| s.1))
        .bind(error)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// Detaches a ticket from its threat or control (the work item in the tracker stays).
    pub async fn delete_ticket(&self, project_id: Uuid, id: Uuid) -> Result<()> {
        let done = sqlx::query("DELETE FROM tracker_tickets WHERE id = $1 AND project_id = $2")
            .bind(id)
            .bind(project_id)
            .execute(&self.pool)
            .await?;
        if done.rows_affected() == 0 {
            return Err(StorageError::NotFound("ticket"));
        }
        Ok(())
    }
}
