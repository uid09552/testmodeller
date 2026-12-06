//! Dismissed architecture tasks (ADR 0055).

use sqlx::Row;
use tm_domain::threat::tasks::Dismissal;
use uuid::Uuid;

use crate::{Result, StorageError, Store};

impl Store {
    /// The dismissed tasks of a threat model.
    pub async fn list_task_dismissals(&self, tm: Uuid) -> Result<Vec<Dismissal>> {
        let rows = sqlx::query(
            "SELECT rule_id, component_id, reason FROM tm_arch_task_dismissals
             WHERE threat_model_id = $1 ORDER BY created_at",
        )
        .bind(tm)
        .fetch_all(&self.pool)
        .await?;
        rows.iter()
            .map(|r| {
                Ok((
                    r.try_get("rule_id")?,
                    r.try_get("component_id")?,
                    r.try_get("reason")?,
                ))
            })
            .collect()
    }

    /// Dismisses the task of a rule on a component of the threat model (`NotFound` for another's component).
    pub async fn dismiss_task(
        &self,
        tm: Uuid,
        rule_id: &str,
        component: Uuid,
        reason: &str,
        by: Option<&str>,
    ) -> Result<()> {
        let owned: bool = sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM tm_components WHERE id = $1 AND threat_model_id = $2)",
        )
        .bind(component)
        .bind(tm)
        .fetch_one(&self.pool)
        .await?;
        if !owned {
            return Err(StorageError::NotFound("component"));
        }
        sqlx::query(
            "INSERT INTO tm_arch_task_dismissals (threat_model_id, component_id, rule_id, reason, decided_by)
             VALUES ($1, $2, $3, $4, $5)
             ON CONFLICT (component_id, rule_id) DO UPDATE SET reason = $4, decided_by = $5, created_at = now()",
        )
        .bind(tm)
        .bind(component)
        .bind(rule_id)
        .bind(reason)
        .bind(by)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// Takes a dismissal back.
    pub async fn reopen_task(&self, tm: Uuid, rule_id: &str, component: Uuid) -> Result<()> {
        let done = sqlx::query(
            "DELETE FROM tm_arch_task_dismissals WHERE threat_model_id = $1 AND component_id = $2 AND rule_id = $3",
        )
        .bind(tm)
        .bind(component)
        .bind(rule_id)
        .execute(&self.pool)
        .await?;
        if done.rows_affected() == 0 {
            return Err(StorageError::NotFound("dismissal"));
        }
        Ok(())
    }
}
