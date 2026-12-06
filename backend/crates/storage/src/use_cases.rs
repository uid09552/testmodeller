//! Use cases of a threat model (ADR 0053).

use chrono::{DateTime, Utc};
use sqlx::postgres::PgRow;
use sqlx::Row;
use tm_domain::threat::usecase::Step;
use uuid::Uuid;

use crate::{Result, StorageError, Store};

/// A stored use case.
#[derive(Debug, Clone, PartialEq)]
pub struct UseCase {
    pub id: Uuid,
    pub name: String,
    pub actor: Option<String>,
    pub steps: Vec<Step>,
    pub asset_ids: Vec<Uuid>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

/// A feature with a scenario, the source of a draft.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ScenarioFeature {
    pub name: String,
    pub scenario: String,
}

fn use_case(r: &PgRow) -> Result<UseCase> {
    let steps: serde_json::Value = r.try_get("steps")?;
    Ok(UseCase {
        id: r.try_get("id")?,
        name: r.try_get("name")?,
        actor: r.try_get("actor")?,
        steps: serde_json::from_value(steps).map_err(|e| StorageError::Invalid(e.to_string()))?,
        asset_ids: r.try_get("asset_ids")?,
        created_at: r.try_get("created_at")?,
        updated_at: r.try_get("updated_at")?,
    })
}

impl Store {
    /// The use cases of a threat model, oldest first.
    pub async fn list_use_cases(&self, tm: Uuid) -> Result<Vec<UseCase>> {
        let rows = sqlx::query(
            "SELECT * FROM tm_use_cases WHERE threat_model_id = $1 ORDER BY created_at, id",
        )
        .bind(tm)
        .fetch_all(&self.pool)
        .await?;
        rows.iter().map(use_case).collect()
    }

    /// One use case of the threat model (`NotFound` for another's).
    pub async fn get_use_case(&self, tm: Uuid, id: Uuid) -> Result<UseCase> {
        let row = sqlx::query("SELECT * FROM tm_use_cases WHERE id = $1 AND threat_model_id = $2")
            .bind(id)
            .bind(tm)
            .fetch_optional(&self.pool)
            .await?
            .ok_or(StorageError::NotFound("use case"))?;
        use_case(&row)
    }

    /// Checks that components, flows and assets belong to the threat model.
    async fn check_use_case_links(&self, tm: Uuid, steps: &[Step], assets: &[Uuid]) -> Result<()> {
        let components: Vec<Uuid> = steps.iter().filter_map(|s| s.component_id).collect();
        let flows: Vec<Uuid> = steps.iter().filter_map(|s| s.flow_id).collect();
        for (table, mut ids, label) in [
            ("tm_components", components, "component"),
            ("tm_flows", flows, "flow"),
            ("tm_assets", assets.to_vec(), "asset"),
        ] {
            ids.sort();
            ids.dedup();
            let found: i64 = sqlx::query_scalar(&format!(
                "SELECT count(*) FROM {table} WHERE threat_model_id = $1 AND id = ANY($2)"
            ))
            .bind(tm)
            .bind(&ids)
            .fetch_one(&self.pool)
            .await?;
            if found != ids.len() as i64 {
                return Err(StorageError::NotFound(label));
            }
        }
        Ok(())
    }

    /// Creates a use case.
    pub async fn create_use_case(
        &self,
        tm: Uuid,
        name: &str,
        actor: Option<&str>,
        steps: &[Step],
        assets: &[Uuid],
        by: Option<&str>,
    ) -> Result<Uuid> {
        self.check_use_case_links(tm, steps, assets).await?;
        let id = Uuid::new_v4();
        sqlx::query(
            "INSERT INTO tm_use_cases (id, threat_model_id, name, actor, steps, asset_ids, created_by)
             VALUES ($1, $2, $3, $4, $5, $6, $7)",
        )
        .bind(id)
        .bind(tm)
        .bind(name)
        .bind(actor)
        .bind(serde_json::to_value(steps).map_err(|e| StorageError::Invalid(e.to_string()))?)
        .bind(assets)
        .bind(by)
        .execute(&self.pool)
        .await?;
        Ok(id)
    }

    /// Replaces a use case.
    pub async fn update_use_case(
        &self,
        tm: Uuid,
        id: Uuid,
        name: &str,
        actor: Option<&str>,
        steps: &[Step],
        assets: &[Uuid],
    ) -> Result<()> {
        self.get_use_case(tm, id).await?;
        self.check_use_case_links(tm, steps, assets).await?;
        sqlx::query(
            "UPDATE tm_use_cases SET name = $3, actor = $4, steps = $5, asset_ids = $6, updated_at = now()
             WHERE id = $1 AND threat_model_id = $2",
        )
        .bind(id)
        .bind(tm)
        .bind(name)
        .bind(actor)
        .bind(serde_json::to_value(steps).map_err(|e| StorageError::Invalid(e.to_string()))?)
        .bind(assets)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// Deletes a use case.
    pub async fn delete_use_case(&self, tm: Uuid, id: Uuid) -> Result<()> {
        let done = sqlx::query("DELETE FROM tm_use_cases WHERE id = $1 AND threat_model_id = $2")
            .bind(id)
            .bind(tm)
            .execute(&self.pool)
            .await?;
        if done.rows_affected() == 0 {
            return Err(StorageError::NotFound("use case"));
        }
        Ok(())
    }

    /// Features of the threat model's project that have a scenario description.
    pub async fn scenario_features(&self, tm: Uuid) -> Result<Vec<ScenarioFeature>> {
        let rows = sqlx::query(
            "SELECT f.name, f.scenario_description FROM features f
             JOIN components c ON c.id = f.component_id
             JOIN threat_models t ON t.project_id = c.project_id
             WHERE t.id = $1 AND coalesce(trim(f.scenario_description), '') <> ''
             ORDER BY f.created_at, f.id LIMIT 200",
        )
        .bind(tm)
        .fetch_all(&self.pool)
        .await?;
        rows.iter()
            .map(|r| {
                Ok(ScenarioFeature {
                    name: r.try_get("name")?,
                    scenario: r.try_get("scenario_description")?,
                })
            })
            .collect()
    }
}
