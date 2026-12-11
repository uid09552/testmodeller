//! Saved views of a project's lists (ADR 0075).

use chrono::{DateTime, Utc};
use sqlx::postgres::PgRow;
use sqlx::Row;
use uuid::Uuid;

use crate::{Result, StorageError, Store};

/// Most views per project and area.
pub const MAX_VIEWS: i64 = 50;

/// A saved view.
#[derive(Debug, Clone, PartialEq)]
pub struct SavedView {
    pub id: Uuid,
    pub project_id: Uuid,
    pub area: String,
    pub name: String,
    /// Opaque to the server: what the UI saved.
    pub state: serde_json::Value,
    pub created_by: Option<String>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

fn view(row: &PgRow) -> std::result::Result<SavedView, sqlx::Error> {
    Ok(SavedView {
        id: row.try_get("id")?,
        project_id: row.try_get("project_id")?,
        area: row.try_get("area")?,
        name: row.try_get("name")?,
        state: row.try_get("state")?,
        created_by: row.try_get("created_by")?,
        created_at: row.try_get("created_at")?,
        updated_at: row.try_get("updated_at")?,
    })
}

fn name_taken(e: sqlx::Error) -> StorageError {
    match &e {
        sqlx::Error::Database(d) if d.is_unique_violation() => {
            StorageError::Conflict("a view with this name exists".into())
        }
        _ => e.into(),
    }
}

impl Store {
    /// The views of a project, optionally of one area, by name.
    pub async fn list_views(&self, project_id: Uuid, area: Option<&str>) -> Result<Vec<SavedView>> {
        self.get_project(project_id).await?;
        let rows = sqlx::query(
            "SELECT * FROM saved_views WHERE project_id = $1 AND ($2::text IS NULL OR area = $2)
             ORDER BY lower(name), id",
        )
        .bind(project_id)
        .bind(area)
        .fetch_all(&self.pool)
        .await?;
        Ok(rows
            .iter()
            .map(view)
            .collect::<std::result::Result<_, _>>()?)
    }

    /// Saves a view; `Conflict` for a name in use in the area or at the limit.
    pub async fn create_view(
        &self,
        project_id: Uuid,
        area: &str,
        name: &str,
        state: &serde_json::Value,
        created_by: Option<&str>,
    ) -> Result<SavedView> {
        self.get_project(project_id).await?;
        let mut tx = self.pool.begin().await?;
        let count: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM saved_views WHERE project_id = $1 AND area = $2",
        )
        .bind(project_id)
        .bind(area)
        .fetch_one(&mut *tx)
        .await?;
        if count >= MAX_VIEWS {
            return Err(StorageError::Conflict(format!(
                "a list may have at most {MAX_VIEWS} saved views"
            )));
        }
        let row = sqlx::query(
            "INSERT INTO saved_views (id, project_id, area, name, state, created_by)
             VALUES ($1, $2, $3, $4, $5, $6) RETURNING *",
        )
        .bind(Uuid::new_v4())
        .bind(project_id)
        .bind(area)
        .bind(name)
        .bind(state)
        .bind(created_by)
        .fetch_one(&mut *tx)
        .await
        .map_err(name_taken)?;
        tx.commit().await?;
        Ok(view(&row)?)
    }

    /// Renames a view and/or replaces its state; a view of another project is not found.
    pub async fn update_view(
        &self,
        project_id: Uuid,
        id: Uuid,
        name: &str,
        state: Option<&serde_json::Value>,
    ) -> Result<SavedView> {
        let row = sqlx::query(
            "UPDATE saved_views SET name = $3, state = COALESCE($4, state), updated_at = now()
             WHERE id = $1 AND project_id = $2 RETURNING *",
        )
        .bind(id)
        .bind(project_id)
        .bind(name)
        .bind(state)
        .fetch_optional(&self.pool)
        .await
        .map_err(name_taken)?
        .ok_or(StorageError::NotFound("view"))?;
        Ok(view(&row)?)
    }

    /// Deletes a view of the project.
    pub async fn delete_view(&self, project_id: Uuid, id: Uuid) -> Result<()> {
        let done = sqlx::query("DELETE FROM saved_views WHERE id = $1 AND project_id = $2")
            .bind(id)
            .bind(project_id)
            .execute(&self.pool)
            .await?;
        if done.rows_affected() == 0 {
            return Err(StorageError::NotFound("view"));
        }
        Ok(())
    }
}
