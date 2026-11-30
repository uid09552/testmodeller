//! Disaster recovery storage (ADR 0032).
//!
//! The tenant is on `dr_services`. Every item query carries the service id, so an item id of
//! another service is "not found" whatever its owner. Item `data` is validated by
//! `tm_domain::dr` before it gets here.

use chrono::{DateTime, Utc};
use serde_json::Value;
use sqlx::postgres::PgRow;
use sqlx::Row;
use tm_domain::dr::{Criticality, ItemKind, ProfileInput, ServiceInput};
use uuid::Uuid;

use crate::{Result, StorageError, Store};

/// Audit entries returned per service.
const AUDIT_LIMIT: i64 = 200;

/// An IT service: a project with its disaster recovery profile (ADR 0033). Name and description
/// are the project's; a project that has no profile yet reads as the defaults.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DrService {
    pub id: Uuid,
    pub tenant_id: String,
    pub input: ServiceInput,
    pub version: i32,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

/// A stored item of an IT service.
#[derive(Debug, Clone, PartialEq)]
pub struct DrItem {
    pub id: Uuid,
    pub service_id: Uuid,
    pub kind: ItemKind,
    pub data: Value,
    pub version: i32,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

/// One audit entry.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DrAudit {
    pub id: i64,
    pub actor: Option<String>,
    pub action: String,
    pub entity: String,
    pub entity_id: Option<Uuid>,
    pub at: DateTime<Utc>,
}

fn minutes(row: &PgRow, col: &str) -> std::result::Result<Option<u32>, sqlx::Error> {
    Ok(row.try_get::<Option<i32>, _>(col)?.map(|v| v.max(0) as u32))
}

fn service(row: &PgRow) -> std::result::Result<DrService, sqlx::Error> {
    let criticality: Option<String> = row.try_get("criticality")?;
    Ok(DrService {
        id: row.try_get("id")?,
        tenant_id: row.try_get("tenant_id")?,
        input: ServiceInput {
            name: row.try_get("name")?,
            description: row
                .try_get::<Option<String>, _>("description")?
                .unwrap_or_default(),
            owner: row
                .try_get::<Option<String>, _>("owner")?
                .unwrap_or_default(),
            criticality: criticality
                .as_deref()
                .and_then(Criticality::parse)
                .unwrap_or(Criticality::Tier3),
            mtpd_minutes: minutes(row, "mtpd_minutes")?,
            rto_minutes: minutes(row, "rto_minutes")?,
            rpo_minutes: minutes(row, "rpo_minutes")?,
        },
        version: row.try_get::<Option<i32>, _>("version")?.unwrap_or(1),
        created_at: row.try_get("created_at")?,
        updated_at: row.try_get("updated_at")?,
    })
}

fn kind_of(s: &str) -> ItemKind {
    ItemKind::parse(s).unwrap_or(ItemKind::Run)
}

fn item(row: &PgRow) -> std::result::Result<DrItem, sqlx::Error> {
    let kind: String = row.try_get("kind")?;
    Ok(DrItem {
        id: row.try_get("id")?,
        service_id: row.try_get("service_id")?,
        kind: kind_of(&kind),
        data: row.try_get("data")?,
        version: row.try_get("version")?,
        created_at: row.try_get("created_at")?,
        updated_at: row.try_get("updated_at")?,
    })
}

/// A project joined with its disaster recovery plan. A project has a plan only when one was created
/// (ADR 0044): the inner join leaves projects without one out.
const SERVICE_SELECT: &str = "SELECT p.id, p.tenant_id, p.name, p.description,
        d.owner, d.criticality, d.mtpd_minutes, d.rto_minutes, d.rpo_minutes, d.version,
        p.created_at, d.updated_at AS updated_at
     FROM projects p JOIN dr_services d ON d.id = p.id";

fn to_i32(v: Option<u32>) -> Option<i32> {
    v.map(|v| v as i32)
}

impl Store {
    /// The IT services of `tenant`: its projects that have a disaster recovery plan, oldest first.
    pub async fn list_dr_services(&self, tenant: &str) -> Result<Vec<DrService>> {
        let rows = sqlx::query(&format!(
            "{SERVICE_SELECT} WHERE p.tenant_id = $1 ORDER BY p.created_at, p.id LIMIT 1000"
        ))
        .bind(tenant)
        .fetch_all(&self.pool)
        .await?;
        Ok(rows
            .iter()
            .map(service)
            .collect::<std::result::Result<_, _>>()?)
    }

    /// One IT service by project id; the caller has checked the tenant. A project without a plan is not found.
    pub async fn get_dr_service(&self, id: Uuid) -> Result<DrService> {
        let row = sqlx::query(&format!("{SERVICE_SELECT} WHERE p.id = $1"))
            .bind(id)
            .fetch_optional(&self.pool)
            .await?
            .ok_or(StorageError::NotFound("disaster recovery plan"))?;
        Ok(service(&row)?)
    }

    /// Creates the disaster recovery plan of a project, at the defaults (version 1). A project that
    /// already has one is a conflict; one that does not exist is not found.
    pub async fn create_dr_plan(&self, id: Uuid, created_by: Option<&str>) -> Result<DrService> {
        let exists: Option<Uuid> = sqlx::query_scalar("SELECT id FROM projects WHERE id = $1")
            .bind(id)
            .fetch_optional(&self.pool)
            .await?;
        exists.ok_or(StorageError::NotFound("project"))?;
        let made = sqlx::query(
            "INSERT INTO dr_services (id, created_by) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING",
        )
        .bind(id)
        .bind(created_by)
        .execute(&self.pool)
        .await?
        .rows_affected();
        if made == 0 {
            return Err(StorageError::Conflict(
                "the project already has a disaster recovery plan".into(),
            ));
        }
        self.get_dr_service(id).await
    }

    /// Deletes the plan of a project with everything in it (elements, runbooks, runs, versions...); the project stays.
    pub async fn delete_dr_plan(&self, id: Uuid) -> Result<()> {
        let done = sqlx::query("DELETE FROM dr_services WHERE id = $1")
            .bind(id)
            .execute(&self.pool)
            .await?
            .rows_affected();
        if done == 0 {
            return Err(StorageError::NotFound("disaster recovery plan"));
        }
        Ok(())
    }

    /// Changes the disaster recovery profile of a plan if it is still at `version` (a new plan is at version 1);
    /// a project without a plan is not found.
    pub async fn update_dr_service(
        &self,
        id: Uuid,
        profile: &ProfileInput,
        version: i32,
    ) -> Result<DrService> {
        let done = sqlx::query(
            "UPDATE dr_services SET owner=$3, criticality=$4, mtpd_minutes=$5, rto_minutes=$6,
                 rpo_minutes=$7, version = version + 1, updated_at = now()
             WHERE id = $1 AND version = $2",
        )
        .bind(id)
        .bind(version)
        .bind(&profile.owner)
        .bind(profile.criticality.as_str())
        .bind(to_i32(profile.mtpd_minutes))
        .bind(to_i32(profile.rto_minutes))
        .bind(to_i32(profile.rpo_minutes))
        .execute(&self.pool)
        .await?
        .rows_affected();
        if done == 0 {
            // No row to change: either there is no plan, or somebody changed it first.
            self.get_dr_service(id).await?;
            return Err(StorageError::VersionMismatch);
        }
        self.get_dr_service(id).await
    }

    /// Items of a kind of `service`, at most `kind.max_per_service()`.
    pub async fn list_dr_items(
        &self,
        service_id: Uuid,
        kind: ItemKind,
        newest_first: bool,
    ) -> Result<Vec<DrItem>> {
        let order = if newest_first {
            "created_at DESC, id"
        } else {
            "created_at, id"
        };
        let rows = sqlx::query(&format!(
            "SELECT id, service_id, kind, data, version, created_at, updated_at
             FROM dr_items WHERE service_id = $1 AND kind = $2 ORDER BY {order} LIMIT $3"
        ))
        .bind(service_id)
        .bind(kind.as_str())
        .bind(kind.max_per_service())
        .fetch_all(&self.pool)
        .await?;
        Ok(rows
            .iter()
            .map(item)
            .collect::<std::result::Result<_, _>>()?)
    }

    /// One item of `service`; an id of another service is "not found".
    pub async fn get_dr_item(&self, service_id: Uuid, kind: ItemKind, id: Uuid) -> Result<DrItem> {
        let row = sqlx::query(
            "SELECT id, service_id, kind, data, version, created_at, updated_at
             FROM dr_items WHERE id = $1 AND service_id = $2 AND kind = $3",
        )
        .bind(id)
        .bind(service_id)
        .bind(kind.as_str())
        .fetch_optional(&self.pool)
        .await?
        .ok_or(StorageError::NotFound(kind.entity()))?;
        Ok(item(&row)?)
    }

    /// Whether `id` is an item of `kind` in `service`.
    pub async fn dr_item_exists(&self, service_id: Uuid, kind: ItemKind, id: Uuid) -> Result<bool> {
        Ok(sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM dr_items WHERE id = $1 AND service_id = $2 AND kind = $3)",
        )
        .bind(id)
        .bind(service_id)
        .bind(kind.as_str())
        .fetch_one(&self.pool)
        .await?)
    }

    /// Creates an item; at most `kind.max_per_service()` of a kind per service.
    pub async fn create_dr_item(
        &self,
        service_id: Uuid,
        kind: ItemKind,
        data: &Value,
    ) -> Result<DrItem> {
        let mut tx = self.pool.begin().await?;
        // Locks the service row, which serialises creations so the cap holds.
        let locked: Option<Uuid> =
            sqlx::query_scalar("SELECT id FROM dr_services WHERE id = $1 FOR UPDATE")
                .bind(service_id)
                .fetch_optional(&mut *tx)
                .await?;
        locked.ok_or(StorageError::NotFound("disaster recovery plan"))?;
        let count: i64 =
            sqlx::query_scalar("SELECT count(*) FROM dr_items WHERE service_id = $1 AND kind = $2")
                .bind(service_id)
                .bind(kind.as_str())
                .fetch_one(&mut *tx)
                .await?;
        if count >= kind.max_per_service() {
            return Err(StorageError::Invalid(format!(
                "at most {} {}s per IT service",
                kind.max_per_service(),
                kind.entity()
            )));
        }
        let row = sqlx::query(
            "INSERT INTO dr_items (id, service_id, kind, data) VALUES ($1,$2,$3,$4)
             RETURNING id, service_id, kind, data, version, created_at, updated_at",
        )
        .bind(Uuid::new_v4())
        .bind(service_id)
        .bind(kind.as_str())
        .bind(data)
        .fetch_one(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(item(&row)?)
    }

    /// Replaces the data of an item of `service`. With `version`, only if it is still current.
    pub async fn replace_dr_item(
        &self,
        service_id: Uuid,
        kind: ItemKind,
        id: Uuid,
        data: &Value,
        version: Option<i32>,
    ) -> Result<DrItem> {
        let row = sqlx::query(
            "UPDATE dr_items SET data = $4, version = version + 1, updated_at = now()
             WHERE id = $1 AND service_id = $2 AND kind = $3 AND ($5::int IS NULL OR version = $5)
             RETURNING id, service_id, kind, data, version, created_at, updated_at",
        )
        .bind(id)
        .bind(service_id)
        .bind(kind.as_str())
        .bind(data)
        .bind(version)
        .fetch_optional(&self.pool)
        .await?;
        match row {
            Some(r) => Ok(item(&r)?),
            None => {
                self.get_dr_item(service_id, kind, id).await?;
                Err(StorageError::VersionMismatch)
            }
        }
    }

    /// Deletes an item of `service`.
    pub async fn delete_dr_item(&self, service_id: Uuid, kind: ItemKind, id: Uuid) -> Result<()> {
        let n = sqlx::query("DELETE FROM dr_items WHERE id = $1 AND service_id = $2 AND kind = $3")
            .bind(id)
            .bind(service_id)
            .bind(kind.as_str())
            .execute(&self.pool)
            .await?
            .rows_affected();
        if n == 0 {
            return Err(StorageError::NotFound(kind.entity()));
        }
        Ok(())
    }

    /// The items of the given kinds across all services of `tenant` (for the cockpit), at most
    /// 20 000. A runbook comes without its steps: readiness does not need them, and they are the
    /// bulk of the data.
    pub async fn list_dr_items_of_tenant(
        &self,
        tenant: &str,
        kinds: &[ItemKind],
    ) -> Result<Vec<DrItem>> {
        let kinds: Vec<&str> = kinds.iter().map(|k| k.as_str()).collect();
        let rows = sqlx::query(
            "SELECT i.id, i.service_id, i.kind,
                    CASE WHEN i.kind = 'runbook' THEN i.data - 'steps' ELSE i.data END AS data,
                    i.version, i.created_at, i.updated_at
             FROM dr_items i JOIN projects p ON p.id = i.service_id
             WHERE p.tenant_id = $1 AND i.kind = ANY($2) ORDER BY i.created_at, i.id LIMIT 20000",
        )
        .bind(tenant)
        .bind(&kinds)
        .fetch_all(&self.pool)
        .await?;
        Ok(rows
            .iter()
            .map(item)
            .collect::<std::result::Result<_, _>>()?)
    }

    /// Records who did what. Never content.
    pub async fn dr_audit(
        &self,
        tenant: &str,
        service_id: Uuid,
        actor: Option<&str>,
        action: &str,
        entity: &str,
        entity_id: Option<Uuid>,
    ) -> Result<()> {
        sqlx::query(
            "INSERT INTO dr_audit (tenant_id, service_id, actor, action, entity, entity_id)
             VALUES ($1,$2,$3,$4,$5,$6)",
        )
        .bind(tenant)
        .bind(service_id)
        .bind(actor)
        .bind(action)
        .bind(entity)
        .bind(entity_id)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// The newest audit entries of a service of `tenant`.
    pub async fn list_dr_audit(&self, tenant: &str, service_id: Uuid) -> Result<Vec<DrAudit>> {
        let rows = sqlx::query(
            "SELECT id, actor, action, entity, entity_id, at FROM dr_audit
             WHERE tenant_id = $1 AND service_id = $2 ORDER BY at DESC, id DESC LIMIT $3",
        )
        .bind(tenant)
        .bind(service_id)
        .bind(AUDIT_LIMIT)
        .fetch_all(&self.pool)
        .await?;
        rows.iter()
            .map(|r| {
                Ok(DrAudit {
                    id: r.try_get("id")?,
                    actor: r.try_get("actor")?,
                    action: r.try_get("action")?,
                    entity: r.try_get("entity")?,
                    entity_id: r.try_get("entity_id")?,
                    at: r.try_get("at")?,
                })
            })
            .collect::<std::result::Result<_, sqlx::Error>>()
            .map_err(Into::into)
    }
}
