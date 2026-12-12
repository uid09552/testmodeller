//! CI connection of a project (ADR 0079). The token arrives sealed; this module never sees it in clear.

use chrono::{DateTime, Utc};
use sqlx::postgres::PgRow;
use sqlx::Row;
use uuid::Uuid;

use crate::webhooks::SealedSecret;
use crate::{Result, StorageError, Store};

/// A stored connection, without its token.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CiConnection {
    pub project_id: Uuid,
    /// `github-actions` or `azure-pipelines`.
    pub provider: String,
    /// Own server (GitHub Enterprise, Azure DevOps Server); the public service when empty.
    pub base_url: Option<String>,
    /// `owner/repo` (GitHub) or `organization/project` (Azure DevOps).
    pub repository: String,
    pub artifact_name: String,
    /// `junit` or `cucumber`.
    pub format: String,
    pub enabled: bool,
    /// The artefact (GitHub) or build (Azure) read last.
    pub last_artifact: Option<String>,
    pub last_synced_at: Option<DateTime<Utc>>,
    /// `imported`, `unchanged` or `failed`.
    pub last_status: Option<String>,
    pub last_error: Option<String>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

/// Fields of a connection that a client sets.
#[derive(Debug, Clone)]
pub struct CiFields {
    pub provider: String,
    pub base_url: Option<String>,
    pub repository: String,
    pub artifact_name: String,
    pub format: String,
    pub enabled: bool,
}

fn connection(row: &PgRow) -> std::result::Result<CiConnection, sqlx::Error> {
    Ok(CiConnection {
        project_id: row.try_get("project_id")?,
        provider: row.try_get("provider")?,
        base_url: row.try_get("base_url")?,
        repository: row.try_get("repository")?,
        artifact_name: row.try_get("artifact_name")?,
        format: row.try_get("format")?,
        enabled: row.try_get("enabled")?,
        last_artifact: row.try_get("last_artifact")?,
        last_synced_at: row.try_get("last_synced_at")?,
        last_status: row.try_get("last_status")?,
        last_error: row.try_get("last_error")?,
        created_at: row.try_get("created_at")?,
        updated_at: row.try_get("updated_at")?,
    })
}

impl Store {
    /// The connection of a project, if it has one.
    pub async fn get_ci(&self, project_id: Uuid) -> Result<Option<CiConnection>> {
        self.get_project(project_id).await?;
        let row = sqlx::query("SELECT * FROM ci_connections WHERE project_id = $1")
            .bind(project_id)
            .fetch_optional(&self.pool)
            .await?;
        Ok(row.as_ref().map(connection).transpose()?)
    }

    /// The sealed token of a project's connection.
    pub async fn ci_secret(&self, project_id: Uuid) -> Result<SealedSecret> {
        let row = sqlx::query(
            "SELECT secret_nonce, secret_ciphertext FROM ci_connections WHERE project_id = $1",
        )
        .bind(project_id)
        .fetch_optional(&self.pool)
        .await?
        .ok_or(StorageError::NotFound("CI connection"))?;
        Ok((
            row.try_get("secret_nonce")?,
            row.try_get("secret_ciphertext")?,
        ))
    }

    /// Creates or replaces the connection. A `None` secret keeps the stored one (and then a connection must exist).
    /// Changing what is read resets the last result.
    pub async fn save_ci(
        &self,
        project_id: Uuid,
        f: &CiFields,
        secret: Option<&SealedSecret>,
        created_by: Option<&str>,
    ) -> Result<CiConnection> {
        self.get_project(project_id).await?;
        let row = match secret {
            Some(s) => {
                sqlx::query(
                    "INSERT INTO ci_connections (project_id, provider, base_url, repository, artifact_name,
                         format, enabled, secret_nonce, secret_ciphertext, created_by)
                     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
                     ON CONFLICT (project_id) DO UPDATE SET provider = $2, base_url = $3, repository = $4,
                         artifact_name = $5, format = $6, enabled = $7, secret_nonce = $8,
                         secret_ciphertext = $9, last_artifact = NULL, updated_at = now()
                     RETURNING *",
                )
                .bind(project_id)
                .bind(&f.provider)
                .bind(&f.base_url)
                .bind(&f.repository)
                .bind(&f.artifact_name)
                .bind(&f.format)
                .bind(f.enabled)
                .bind(&s.0)
                .bind(&s.1)
                .bind(created_by)
                .fetch_one(&self.pool)
                .await?
            }
            None => sqlx::query(
                "UPDATE ci_connections SET provider = $2, base_url = $3, repository = $4, artifact_name = $5,
                     format = $6, enabled = $7, updated_at = now(),
                     last_artifact = CASE WHEN provider = $2 AND base_url IS NOT DISTINCT FROM $3
                         AND repository = $4 AND artifact_name = $5 AND format = $6 THEN last_artifact END
                 WHERE project_id = $1 RETURNING *",
            )
            .bind(project_id)
            .bind(&f.provider)
            .bind(&f.base_url)
            .bind(&f.repository)
            .bind(&f.artifact_name)
            .bind(&f.format)
            .bind(f.enabled)
            .fetch_optional(&self.pool)
            .await?
            .ok_or(StorageError::NotFound("CI connection"))?,
        };
        Ok(connection(&row)?)
    }

    /// Removes the connection; imported results stay.
    pub async fn delete_ci(&self, project_id: Uuid) -> Result<()> {
        let done = sqlx::query("DELETE FROM ci_connections WHERE project_id = $1")
            .bind(project_id)
            .execute(&self.pool)
            .await?;
        if done.rows_affected() == 0 {
            return Err(StorageError::NotFound("CI connection"));
        }
        Ok(())
    }

    /// Every enabled connection, for the background sync.
    pub async fn enabled_ci(&self) -> Result<Vec<CiConnection>> {
        let rows = sqlx::query("SELECT * FROM ci_connections WHERE enabled")
            .fetch_all(&self.pool)
            .await?;
        Ok(rows
            .iter()
            .map(connection)
            .collect::<std::result::Result<_, _>>()?)
    }

    /// Records how the last sync went. `artifact` is kept when `None` (a failure keeps the last good one).
    pub async fn record_ci_sync(
        &self,
        project_id: Uuid,
        status: &str,
        artifact: Option<&str>,
        error: Option<&str>,
    ) -> Result<()> {
        sqlx::query(
            "UPDATE ci_connections SET last_status = $2, last_error = $4, last_synced_at = now(),
                 last_artifact = COALESCE($3, last_artifact)
             WHERE project_id = $1",
        )
        .bind(project_id)
        .bind(status)
        .bind(artifact)
        .bind(error)
        .execute(&self.pool)
        .await?;
        Ok(())
    }
}
