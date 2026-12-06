//! The template library of a tenant (ADR 0058).

use chrono::{DateTime, Utc};
use sqlx::postgres::PgRow;
use sqlx::Row;
use uuid::Uuid;

use crate::{Result, StorageError, Store};

/// A stored template.
#[derive(Debug, Clone, PartialEq)]
pub struct Template {
    pub id: Uuid,
    pub name: String,
    pub description: Option<String>,
    pub payload: serde_json::Value,
    pub created_at: DateTime<Utc>,
}

fn template(r: &PgRow) -> Result<Template> {
    Ok(Template {
        id: r.try_get("id")?,
        name: r.try_get("name")?,
        description: r.try_get("description")?,
        payload: r.try_get("payload")?,
        created_at: r.try_get("created_at")?,
    })
}

impl Store {
    /// The templates of the tenant, by name.
    pub async fn list_templates(&self, tenant: &str) -> Result<Vec<Template>> {
        let rows =
            sqlx::query("SELECT * FROM tm_templates WHERE tenant_id = $1 ORDER BY lower(name)")
                .bind(tenant)
                .fetch_all(&self.pool)
                .await?;
        rows.iter().map(template).collect()
    }

    /// One template of the tenant (`NotFound` for another's).
    pub async fn get_template(&self, tenant: &str, id: Uuid) -> Result<Template> {
        let row = sqlx::query("SELECT * FROM tm_templates WHERE id = $1 AND tenant_id = $2")
            .bind(id)
            .bind(tenant)
            .fetch_optional(&self.pool)
            .await?
            .ok_or(StorageError::NotFound("template"))?;
        template(&row)
    }

    /// Stores a template; the name is unique in the tenant (`Conflict`).
    pub async fn create_template(
        &self,
        tenant: &str,
        name: &str,
        description: Option<&str>,
        payload: &serde_json::Value,
        by: Option<&str>,
    ) -> Result<Uuid> {
        let id = Uuid::new_v4();
        sqlx::query(
            "INSERT INTO tm_templates (id, tenant_id, name, description, payload, created_by) VALUES ($1, $2, $3, $4, $5, $6)",
        )
        .bind(id)
        .bind(tenant)
        .bind(name)
        .bind(description)
        .bind(payload)
        .bind(by)
        .execute(&self.pool)
        .await
        .map_err(|e| match e {
            sqlx::Error::Database(d) if d.is_unique_violation() => {
                StorageError::Conflict(format!("a template named \"{name}\" already exists"))
            }
            e => e.into(),
        })?;
        Ok(id)
    }

    /// Deletes a template of the tenant.
    pub async fn delete_template(&self, tenant: &str, id: Uuid) -> Result<()> {
        let done = sqlx::query("DELETE FROM tm_templates WHERE id = $1 AND tenant_id = $2")
            .bind(id)
            .bind(tenant)
            .execute(&self.pool)
            .await?;
        if done.rows_affected() == 0 {
            return Err(StorageError::NotFound("template"));
        }
        Ok(())
    }
}
