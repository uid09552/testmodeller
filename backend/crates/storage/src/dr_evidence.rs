//! Evidence files of a disaster recovery plan (ADR 0080). Every query carries the service id, so a file id of
//! another service is "not found"; the file's target is checked by the API against the same service.

use chrono::{DateTime, Utc};
use sqlx::postgres::PgRow;
use sqlx::Row;
use uuid::Uuid;

use crate::{Result, StorageError, Store};

/// Files per IT service.
pub const MAX_EVIDENCE_FILES: i64 = 500;
/// Files per target (run, test or action item).
pub const MAX_EVIDENCE_PER_TARGET: i64 = 25;
/// Bytes per IT service.
pub const MAX_EVIDENCE_BYTES: i64 = 200 * 1024 * 1024;

/// What is known about a stored file; its bytes come from [`Store::get_dr_evidence_data`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DrEvidence {
    pub id: Uuid,
    pub service_id: Uuid,
    pub target_kind: String,
    pub target_id: Uuid,
    pub step_id: Option<Uuid>,
    pub name: String,
    pub content_type: String,
    pub size_bytes: i32,
    pub sha256: String,
    pub uploaded_by: Option<String>,
    pub created_at: DateTime<Utc>,
}

/// A file to store.
#[derive(Debug)]
pub struct NewEvidence<'a> {
    pub target_kind: &'a str,
    pub target_id: Uuid,
    pub step_id: Option<Uuid>,
    pub name: &'a str,
    pub content_type: &'a str,
    pub sha256: &'a str,
    pub data: &'a [u8],
    pub uploaded_by: Option<&'a str>,
}

const COLS: &str =
    "id, service_id, target_kind, target_id, step_id, name, content_type, size_bytes, sha256, \
                    uploaded_by, created_at";

fn evidence(r: &PgRow) -> std::result::Result<DrEvidence, sqlx::Error> {
    Ok(DrEvidence {
        id: r.try_get("id")?,
        service_id: r.try_get("service_id")?,
        target_kind: r.try_get("target_kind")?,
        target_id: r.try_get("target_id")?,
        step_id: r.try_get("step_id")?,
        name: r.try_get("name")?,
        content_type: r.try_get("content_type")?,
        size_bytes: r.try_get("size_bytes")?,
        sha256: r.try_get("sha256")?,
        uploaded_by: r.try_get("uploaded_by")?,
        created_at: r.try_get("created_at")?,
    })
}

impl Store {
    /// The files of a service, optionally of one target, oldest first.
    pub async fn list_dr_evidence(
        &self,
        service_id: Uuid,
        target: Option<(&str, Uuid)>,
    ) -> Result<Vec<DrEvidence>> {
        let rows = match target {
            Some((kind, id)) => {
                sqlx::query(&format!(
                    "SELECT {COLS} FROM dr_evidence WHERE service_id = $1 AND target_kind = $2 AND target_id = $3
                     ORDER BY created_at, id"
                ))
                .bind(service_id)
                .bind(kind)
                .bind(id)
                .fetch_all(&self.pool)
                .await?
            }
            None => {
                sqlx::query(&format!(
                    "SELECT {COLS} FROM dr_evidence WHERE service_id = $1 ORDER BY created_at, id LIMIT $2"
                ))
                .bind(service_id)
                .bind(MAX_EVIDENCE_FILES)
                .fetch_all(&self.pool)
                .await?
            }
        };
        Ok(rows
            .iter()
            .map(evidence)
            .collect::<std::result::Result<_, _>>()?)
    }

    /// Stores a file; the limits per target, per service and in bytes hold under a lock on the service.
    pub async fn create_dr_evidence(
        &self,
        service_id: Uuid,
        new: &NewEvidence<'_>,
    ) -> Result<DrEvidence> {
        let mut tx = self.pool.begin().await?;
        let locked: Option<Uuid> =
            sqlx::query_scalar("SELECT id FROM dr_services WHERE id = $1 FOR UPDATE")
                .bind(service_id)
                .fetch_optional(&mut *tx)
                .await?;
        locked.ok_or(StorageError::NotFound("disaster recovery plan"))?;
        let (files, bytes, on_target): (i64, i64, i64) = sqlx::query_as(
            "SELECT count(*), COALESCE(sum(size_bytes), 0)::bigint,
                    count(*) FILTER (WHERE target_kind = $2 AND target_id = $3)
             FROM dr_evidence WHERE service_id = $1",
        )
        .bind(service_id)
        .bind(new.target_kind)
        .bind(new.target_id)
        .fetch_one(&mut *tx)
        .await?;
        if on_target >= MAX_EVIDENCE_PER_TARGET {
            return Err(StorageError::Invalid(format!(
                "at most {MAX_EVIDENCE_PER_TARGET} files per item"
            )));
        }
        if files >= MAX_EVIDENCE_FILES || bytes + new.data.len() as i64 > MAX_EVIDENCE_BYTES {
            return Err(StorageError::Invalid(format!(
                "at most {MAX_EVIDENCE_FILES} files and {} MiB of evidence per IT service",
                MAX_EVIDENCE_BYTES / 1024 / 1024
            )));
        }
        let row = sqlx::query(&format!(
            "INSERT INTO dr_evidence (id, service_id, target_kind, target_id, step_id, name, content_type,
                                      size_bytes, sha256, data, uploaded_by)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING {COLS}"
        ))
        .bind(Uuid::new_v4())
        .bind(service_id)
        .bind(new.target_kind)
        .bind(new.target_id)
        .bind(new.step_id)
        .bind(new.name)
        .bind(new.content_type)
        .bind(new.data.len() as i32)
        .bind(new.sha256)
        .bind(new.data)
        .bind(new.uploaded_by)
        .fetch_one(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(evidence(&row)?)
    }

    /// One file of `service` with its bytes.
    pub async fn get_dr_evidence_data(
        &self,
        service_id: Uuid,
        id: Uuid,
    ) -> Result<(DrEvidence, Vec<u8>)> {
        let row = sqlx::query(&format!(
            "SELECT {COLS}, data FROM dr_evidence WHERE id = $1 AND service_id = $2"
        ))
        .bind(id)
        .bind(service_id)
        .fetch_optional(&self.pool)
        .await?
        .ok_or(StorageError::NotFound("evidence file"))?;
        Ok((evidence(&row)?, row.try_get("data")?))
    }

    /// Deletes a file of `service`.
    pub async fn delete_dr_evidence(&self, service_id: Uuid, id: Uuid) -> Result<()> {
        let done = sqlx::query("DELETE FROM dr_evidence WHERE id = $1 AND service_id = $2")
            .bind(id)
            .bind(service_id)
            .execute(&self.pool)
            .await?;
        if done.rows_affected() == 0 {
            return Err(StorageError::NotFound("evidence file"));
        }
        Ok(())
    }

    /// Removes the files of a deleted run, test or action item.
    pub async fn delete_dr_evidence_of(&self, service_id: Uuid, target_id: Uuid) -> Result<()> {
        sqlx::query("DELETE FROM dr_evidence WHERE service_id = $1 AND target_id = $2")
            .bind(service_id)
            .bind(target_id)
            .execute(&self.pool)
            .await?;
        Ok(())
    }
}
