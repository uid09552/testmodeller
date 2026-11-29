//! Webhooks and their delivery queue (ADR 0028).
//!
//! Secrets arrive sealed (nonce and ciphertext); this module never sees a plaintext secret.
//! A delivery is a row: events are queued in the request that causes them and sent by a
//! worker, so a slow receiver never blocks a request.

use chrono::{DateTime, Utc};
use sqlx::postgres::PgRow;
use sqlx::Row;
use uuid::Uuid;

use crate::{Result, StorageError, Store};

/// Most webhooks one project may have.
pub const MAX_WEBHOOKS: i64 = 10;
/// Attempts before a delivery is given up.
pub const MAX_ATTEMPTS: i32 = 5;

/// A stored webhook, without its secret.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Webhook {
    pub id: Uuid,
    pub project_id: Uuid,
    pub name: String,
    pub url: String,
    pub events: Vec<String>,
    pub enabled: bool,
    pub created_by: Option<String>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

/// Fields of a webhook that a client sets.
#[derive(Debug, Clone)]
pub struct WebhookFields {
    pub name: String,
    pub url: String,
    pub events: Vec<String>,
    pub enabled: bool,
}

/// A sealed secret: `(nonce, ciphertext)`.
pub type SealedSecret = (Vec<u8>, Vec<u8>);

/// One attempt to deliver an event.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Delivery {
    pub id: Uuid,
    pub webhook_id: Uuid,
    pub event: String,
    pub status: String,
    pub attempts: i32,
    pub http_status: Option<i32>,
    pub last_error: Option<String>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

/// A delivery claimed by the worker, with what it needs to send it.
#[derive(Debug, Clone)]
pub struct DueDelivery {
    pub id: Uuid,
    pub webhook_id: Uuid,
    pub event: String,
    pub payload: serde_json::Value,
    pub attempts: i32,
    pub url: String,
    pub secret: SealedSecret,
}

fn webhook(row: &PgRow) -> std::result::Result<Webhook, sqlx::Error> {
    Ok(Webhook {
        id: row.try_get("id")?,
        project_id: row.try_get("project_id")?,
        name: row.try_get("name")?,
        url: row.try_get("url")?,
        events: row.try_get("events")?,
        enabled: row.try_get("enabled")?,
        created_by: row.try_get("created_by")?,
        created_at: row.try_get("created_at")?,
        updated_at: row.try_get("updated_at")?,
    })
}

fn delivery(row: &PgRow) -> std::result::Result<Delivery, sqlx::Error> {
    Ok(Delivery {
        id: row.try_get("id")?,
        webhook_id: row.try_get("webhook_id")?,
        event: row.try_get("event")?,
        status: row.try_get("status")?,
        attempts: row.try_get("attempts")?,
        http_status: row.try_get("http_status")?,
        last_error: row.try_get("last_error")?,
        created_at: row.try_get("created_at")?,
        updated_at: row.try_get("updated_at")?,
    })
}

impl Store {
    /// Creates a webhook of `project_id`.
    pub async fn create_webhook(
        &self,
        project_id: Uuid,
        fields: &WebhookFields,
        secret: &SealedSecret,
        created_by: Option<&str>,
    ) -> Result<Webhook> {
        self.get_project(project_id).await?;
        let mut tx = self.pool.begin().await?;
        let count: i64 = sqlx::query_scalar("SELECT count(*) FROM webhooks WHERE project_id = $1")
            .bind(project_id)
            .fetch_one(&mut *tx)
            .await?;
        if count >= MAX_WEBHOOKS {
            return Err(StorageError::Conflict(format!(
                "a project may have at most {MAX_WEBHOOKS} webhooks"
            )));
        }
        let row = sqlx::query(
            "INSERT INTO webhooks (id, project_id, name, url, events, enabled, secret_nonce,
                                   secret_ciphertext, created_by)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *",
        )
        .bind(Uuid::new_v4())
        .bind(project_id)
        .bind(&fields.name)
        .bind(&fields.url)
        .bind(&fields.events)
        .bind(fields.enabled)
        .bind(&secret.0)
        .bind(&secret.1)
        .bind(created_by)
        .fetch_one(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(webhook(&row)?)
    }

    /// The webhooks of a project, oldest first.
    pub async fn list_webhooks(&self, project_id: Uuid) -> Result<Vec<Webhook>> {
        self.get_project(project_id).await?;
        let rows =
            sqlx::query("SELECT * FROM webhooks WHERE project_id = $1 ORDER BY created_at, id")
                .bind(project_id)
                .fetch_all(&self.pool)
                .await?;
        Ok(rows
            .iter()
            .map(webhook)
            .collect::<std::result::Result<_, _>>()?)
    }

    /// One webhook of `project_id`; a webhook of another project is not found.
    pub async fn get_webhook(&self, project_id: Uuid, id: Uuid) -> Result<Webhook> {
        let row = sqlx::query("SELECT * FROM webhooks WHERE id = $1 AND project_id = $2")
            .bind(id)
            .bind(project_id)
            .fetch_optional(&self.pool)
            .await?
            .ok_or(StorageError::NotFound("webhook"))?;
        Ok(webhook(&row)?)
    }

    /// Replaces the client-set fields of a webhook.
    pub async fn update_webhook(
        &self,
        project_id: Uuid,
        id: Uuid,
        fields: &WebhookFields,
    ) -> Result<Webhook> {
        let row = sqlx::query(
            "UPDATE webhooks SET name = $3, url = $4, events = $5, enabled = $6, updated_at = now()
             WHERE id = $1 AND project_id = $2 RETURNING *",
        )
        .bind(id)
        .bind(project_id)
        .bind(&fields.name)
        .bind(&fields.url)
        .bind(&fields.events)
        .bind(fields.enabled)
        .fetch_optional(&self.pool)
        .await?
        .ok_or(StorageError::NotFound("webhook"))?;
        Ok(webhook(&row)?)
    }

    /// Replaces the sealed secret of a webhook.
    pub async fn rotate_webhook_secret(
        &self,
        project_id: Uuid,
        id: Uuid,
        secret: &SealedSecret,
    ) -> Result<Webhook> {
        let row = sqlx::query(
            "UPDATE webhooks SET secret_nonce = $3, secret_ciphertext = $4, updated_at = now()
             WHERE id = $1 AND project_id = $2 RETURNING *",
        )
        .bind(id)
        .bind(project_id)
        .bind(&secret.0)
        .bind(&secret.1)
        .fetch_optional(&self.pool)
        .await?
        .ok_or(StorageError::NotFound("webhook"))?;
        Ok(webhook(&row)?)
    }

    /// Deletes a webhook with its deliveries.
    pub async fn delete_webhook(&self, project_id: Uuid, id: Uuid) -> Result<()> {
        let done = sqlx::query("DELETE FROM webhooks WHERE id = $1 AND project_id = $2")
            .bind(id)
            .bind(project_id)
            .execute(&self.pool)
            .await?;
        if done.rows_affected() == 0 {
            return Err(StorageError::NotFound("webhook"));
        }
        Ok(())
    }

    /// Queues `event` for every enabled webhook of the project that subscribes to it; returns
    /// how many deliveries were queued.
    pub async fn queue_event(
        &self,
        project_id: Uuid,
        event: &str,
        payload: &serde_json::Value,
    ) -> Result<u64> {
        let done = sqlx::query(
            "INSERT INTO webhook_deliveries (id, webhook_id, event, payload)
             SELECT gen_random_uuid(), w.id, $2, $3 FROM webhooks w
             WHERE w.project_id = $1 AND w.enabled AND $2 = ANY (w.events)",
        )
        .bind(project_id)
        .bind(event)
        .bind(payload)
        .execute(&self.pool)
        .await?;
        Ok(done.rows_affected())
    }

    /// Queues one delivery for one webhook (the `ping` of a test), whatever it subscribes to.
    pub async fn queue_delivery(
        &self,
        project_id: Uuid,
        webhook_id: Uuid,
        event: &str,
        payload: &serde_json::Value,
    ) -> Result<Delivery> {
        self.get_webhook(project_id, webhook_id).await?;
        let row = sqlx::query(
            "INSERT INTO webhook_deliveries (id, webhook_id, event, payload)
             VALUES ($1, $2, $3, $4) RETURNING *",
        )
        .bind(Uuid::new_v4())
        .bind(webhook_id)
        .bind(event)
        .bind(payload)
        .fetch_one(&self.pool)
        .await?;
        Ok(delivery(&row)?)
    }

    /// Recent deliveries of a webhook, newest first.
    pub async fn list_deliveries(
        &self,
        project_id: Uuid,
        webhook_id: Uuid,
        limit: i64,
    ) -> Result<Vec<Delivery>> {
        self.get_webhook(project_id, webhook_id).await?;
        let rows = sqlx::query(
            "SELECT * FROM webhook_deliveries WHERE webhook_id = $1
             ORDER BY created_at DESC, id LIMIT $2",
        )
        .bind(webhook_id)
        .bind(limit)
        .fetch_all(&self.pool)
        .await?;
        Ok(rows
            .iter()
            .map(delivery)
            .collect::<std::result::Result<_, _>>()?)
    }

    /// Claims up to `limit` deliveries that are due and marks them `sending`, counting the
    /// attempt. Rows another worker holds are skipped.
    pub async fn claim_due_deliveries(&self, limit: i64) -> Result<Vec<DueDelivery>> {
        let rows = sqlx::query(
            "WITH due AS (
                 SELECT id FROM webhook_deliveries
                 WHERE status = 'pending' AND next_attempt_at <= now()
                 ORDER BY next_attempt_at, id LIMIT $1 FOR UPDATE SKIP LOCKED
             ), claimed AS (
                 UPDATE webhook_deliveries d
                 SET status = 'sending', attempts = d.attempts + 1, updated_at = now()
                 FROM due WHERE d.id = due.id
                 RETURNING d.id, d.webhook_id, d.event, d.payload, d.attempts
             )
             SELECT c.*, w.url, w.secret_nonce, w.secret_ciphertext
             FROM claimed c JOIN webhooks w ON w.id = c.webhook_id",
        )
        .bind(limit)
        .fetch_all(&self.pool)
        .await?;
        rows.iter()
            .map(|r| {
                Ok(DueDelivery {
                    id: r.try_get("id")?,
                    webhook_id: r.try_get("webhook_id")?,
                    event: r.try_get("event")?,
                    payload: r.try_get("payload")?,
                    attempts: r.try_get("attempts")?,
                    url: r.try_get("url")?,
                    secret: (r.try_get("secret_nonce")?, r.try_get("secret_ciphertext")?),
                })
            })
            .collect::<std::result::Result<_, sqlx::Error>>()
            .map_err(Into::into)
    }

    /// Records the outcome of an attempt. A failure is retried after `retry_in_secs` until
    /// `MAX_ATTEMPTS`, then given up.
    pub async fn record_delivery(
        &self,
        id: Uuid,
        succeeded: bool,
        http_status: Option<i32>,
        error: Option<&str>,
        retry_in_secs: i64,
    ) -> Result<()> {
        sqlx::query(
            "UPDATE webhook_deliveries SET
                 status = CASE WHEN $2 THEN 'succeeded'
                               WHEN attempts >= $6 THEN 'failed' ELSE 'pending' END,
                 http_status = $3, last_error = $4,
                 next_attempt_at = now() + make_interval(secs => $5), updated_at = now()
             WHERE id = $1",
        )
        .bind(id)
        .bind(succeeded)
        .bind(http_status)
        .bind(error)
        .bind(retry_in_secs as f64)
        .bind(MAX_ATTEMPTS)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// Puts deliveries a crashed process left `sending` back in the queue.
    pub async fn requeue_interrupted_deliveries(&self) -> Result<u64> {
        let done = sqlx::query(
            "UPDATE webhook_deliveries SET status = 'pending', updated_at = now()
             WHERE status = 'sending'",
        )
        .execute(&self.pool)
        .await?;
        Ok(done.rows_affected())
    }

    /// Deletes finished deliveries older than `days` days.
    pub async fn purge_deliveries(&self, days: u32) -> Result<u64> {
        let done = sqlx::query(
            "DELETE FROM webhook_deliveries WHERE status IN ('succeeded', 'failed')
               AND updated_at < now() - make_interval(days => $1)",
        )
        .bind(i32::try_from(days).unwrap_or(i32::MAX))
        .execute(&self.pool)
        .await?;
        Ok(done.rows_affected())
    }
}
