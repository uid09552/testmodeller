//! The last drift comparison of a threat model (ADR 0057).

use chrono::{DateTime, Utc};
use sqlx::Row;
use uuid::Uuid;

use crate::{Result, Store};

impl Store {
    /// Replaces the stored findings.
    pub async fn save_drift(
        &self,
        tm: Uuid,
        format: &str,
        findings: &serde_json::Value,
    ) -> Result<()> {
        sqlx::query(
            "INSERT INTO tm_drift_findings (threat_model_id, source_format, findings) VALUES ($1, $2, $3)
             ON CONFLICT (threat_model_id) DO UPDATE SET compared_at = now(), source_format = $2, findings = $3",
        )
        .bind(tm)
        .bind(format)
        .bind(findings)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// The stored findings, if a comparison was made.
    pub async fn get_drift(
        &self,
        tm: Uuid,
    ) -> Result<Option<(DateTime<Utc>, String, serde_json::Value)>> {
        let row = sqlx::query("SELECT compared_at, source_format, findings FROM tm_drift_findings WHERE threat_model_id = $1")
            .bind(tm)
            .fetch_optional(&self.pool)
            .await?;
        row.map(|r| {
            Ok((
                r.try_get("compared_at")?,
                r.try_get("source_format")?,
                r.try_get("findings")?,
            ))
        })
        .transpose()
    }
}
