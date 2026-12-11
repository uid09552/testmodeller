//! The audit log of all areas (ADR 0077): who changed what and when, never the content.

use chrono::{DateTime, Utc};
use sqlx::postgres::PgRow;
use sqlx::Row;
use uuid::Uuid;

use crate::{Result, Store};

/// Most entries one query returns.
pub const MAX_AUDIT_ROWS: i64 = 5000;

/// One entry.
#[derive(Debug, Clone, PartialEq)]
pub struct AuditRow {
    pub id: i64,
    pub actor: Option<String>,
    pub area: String,
    pub action: String,
    pub entity: String,
    pub entity_id: Option<Uuid>,
    pub at: DateTime<Utc>,
}

/// What to record.
#[derive(Debug, Clone)]
pub struct NewAuditRow<'a> {
    pub tenant: &'a str,
    pub actor: Option<&'a str>,
    pub area: &'a str,
    pub action: &'a str,
    pub entity: &'a str,
    pub entity_id: Option<Uuid>,
}

/// Filters of a query; all optional.
#[derive(Debug, Clone, Default)]
pub struct AuditFilter {
    /// Exact actor (`sub`).
    pub actor: Option<String>,
    pub area: Option<String>,
    pub from: Option<DateTime<Utc>>,
    /// Exclusive.
    pub to: Option<DateTime<Utc>>,
}

fn row(r: &PgRow) -> std::result::Result<AuditRow, sqlx::Error> {
    Ok(AuditRow {
        id: r.try_get("id")?,
        actor: r.try_get("actor")?,
        area: r.try_get("area")?,
        action: r.try_get("action")?,
        entity: r.try_get("entity")?,
        entity_id: r.try_get("entity_id")?,
        at: r.try_get("at")?,
    })
}

impl Store {
    /// Appends an entry.
    pub async fn record_audit(&self, e: &NewAuditRow<'_>) -> Result<()> {
        sqlx::query(
            "INSERT INTO audit_log (tenant_id, actor, area, action, entity, entity_id)
             VALUES ($1, $2, $3, $4, $5, $6)",
        )
        .bind(e.tenant)
        .bind(e.actor)
        .bind(e.area)
        .bind(e.action)
        .bind(e.entity)
        .bind(e.entity_id)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// The newest entries of the tenant, newest first, at most `limit` (capped at [`MAX_AUDIT_ROWS`]).
    pub async fn list_audit(
        &self,
        tenant: &str,
        f: &AuditFilter,
        limit: i64,
    ) -> Result<Vec<AuditRow>> {
        let rows = sqlx::query(
            "SELECT id, actor, area, action, entity, entity_id, at FROM audit_log
             WHERE tenant_id = $1
               AND ($2::text IS NULL OR actor = $2)
               AND ($3::text IS NULL OR area = $3)
               AND ($4::timestamptz IS NULL OR at >= $4)
               AND ($5::timestamptz IS NULL OR at < $5)
             ORDER BY at DESC, id DESC
             LIMIT $6",
        )
        .bind(tenant)
        .bind(&f.actor)
        .bind(&f.area)
        .bind(f.from)
        .bind(f.to)
        .bind(limit.clamp(1, MAX_AUDIT_ROWS))
        .fetch_all(&self.pool)
        .await?;
        Ok(rows
            .iter()
            .map(row)
            .collect::<std::result::Result<_, _>>()?)
    }
}
