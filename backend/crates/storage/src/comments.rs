//! Comments on threat model items (ADR 0063).

use chrono::{DateTime, Utc};
use sqlx::postgres::PgRow;
use sqlx::Row;
use uuid::Uuid;

use crate::{Result, StorageError, Store};

/// Most comments one item may hold.
pub const MAX_PER_TARGET: i64 = 200;

/// What a comment is about.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CommentTarget {
    /// A threat.
    Threat,
    /// A control.
    Control,
    /// An architecture component.
    Component,
    /// A data flow.
    Flow,
}

impl CommentTarget {
    /// The wire name.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Threat => "threat",
            Self::Control => "control",
            Self::Component => "component",
            Self::Flow => "flow",
        }
    }

    /// Parses the wire name.
    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "threat" => Some(Self::Threat),
            "control" => Some(Self::Control),
            "component" => Some(Self::Component),
            "flow" => Some(Self::Flow),
            _ => None,
        }
    }

    fn column(self) -> &'static str {
        match self {
            Self::Threat => "threat_id",
            Self::Control => "control_id",
            Self::Component => "component_id",
            Self::Flow => "flow_id",
        }
    }

    fn table(self) -> &'static str {
        match self {
            Self::Threat => "tm_threats",
            Self::Control => "tm_controls",
            Self::Component => "tm_components",
            Self::Flow => "tm_flows",
        }
    }
}

/// A stored comment.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Comment {
    /// Id.
    pub id: Uuid,
    /// Kind of the item it is about.
    pub kind: CommentTarget,
    /// The item.
    pub target_id: Uuid,
    /// Text.
    pub body: String,
    /// Who wrote it.
    pub author: Option<String>,
    /// Who is asked to look at it.
    pub assignee: Option<String>,
    /// When it was resolved.
    pub resolved_at: Option<DateTime<Utc>>,
    /// Who resolved it.
    pub resolved_by: Option<String>,
    /// Written.
    pub created_at: DateTime<Utc>,
    /// Last changed.
    pub updated_at: DateTime<Utc>,
}

/// A change to a comment; `None` leaves a field as it is.
#[derive(Debug, Clone, Default)]
pub struct CommentPatch {
    /// New text.
    pub body: Option<String>,
    /// New assignee; `Some(None)` clears it.
    pub assignee: Option<Option<String>>,
    /// Resolve or reopen.
    pub resolved: Option<bool>,
}

const COLUMNS: &str = "id, threat_id, control_id, component_id, flow_id, body, author, assignee,
    resolved_at, resolved_by, created_at, updated_at";

fn comment(r: &PgRow) -> Result<Comment> {
    let (kind, target_id) = [
        CommentTarget::Threat,
        CommentTarget::Control,
        CommentTarget::Component,
        CommentTarget::Flow,
    ]
    .into_iter()
    .find_map(|k| {
        r.try_get::<Option<Uuid>, _>(k.column())
            .ok()
            .flatten()
            .map(|id| (k, id))
    })
    .ok_or_else(|| StorageError::Invalid("a comment has no target".into()))?;
    Ok(Comment {
        id: r.try_get("id")?,
        kind,
        target_id,
        body: r.try_get("body")?,
        author: r.try_get("author")?,
        assignee: r.try_get("assignee")?,
        resolved_at: r.try_get("resolved_at")?,
        resolved_by: r.try_get("resolved_by")?,
        created_at: r.try_get("created_at")?,
        updated_at: r.try_get("updated_at")?,
    })
}

impl Store {
    /// Comments of a threat model, oldest first, optionally of one item or only open or resolved ones.
    pub async fn list_comments(
        &self,
        tm: Uuid,
        target: Option<(CommentTarget, Uuid)>,
        resolved: Option<bool>,
    ) -> Result<Vec<Comment>> {
        let mut sql = format!("SELECT {COLUMNS} FROM tm_comments WHERE threat_model_id = $1");
        if let Some((k, _)) = target {
            sql.push_str(&format!(" AND {} = $2", k.column()));
        }
        match resolved {
            Some(true) => sql.push_str(" AND resolved_at IS NOT NULL"),
            Some(false) => sql.push_str(" AND resolved_at IS NULL"),
            None => {}
        }
        sql.push_str(" ORDER BY created_at, id");
        let mut q = sqlx::query(&sql).bind(tm);
        if let Some((_, id)) = target {
            q = q.bind(id);
        }
        q.fetch_all(&self.pool).await?.iter().map(comment).collect()
    }

    /// Adds a comment; the item must belong to the threat model (`NotFound` otherwise).
    pub async fn create_comment(
        &self,
        tm: Uuid,
        kind: CommentTarget,
        target: Uuid,
        body: &str,
        author: Option<&str>,
        assignee: Option<&str>,
    ) -> Result<Comment> {
        let mut tx = self.pool.begin().await?;
        let owned: bool = sqlx::query_scalar(&format!(
            "SELECT EXISTS (SELECT 1 FROM {} WHERE id = $1 AND threat_model_id = $2)",
            kind.table()
        ))
        .bind(target)
        .bind(tm)
        .fetch_one(&mut *tx)
        .await?;
        if !owned {
            return Err(StorageError::NotFound("comment target"));
        }
        let n: i64 = sqlx::query_scalar(&format!(
            "SELECT count(*) FROM tm_comments WHERE {} = $1",
            kind.column()
        ))
        .bind(target)
        .fetch_one(&mut *tx)
        .await?;
        if n >= MAX_PER_TARGET {
            return Err(StorageError::Invalid(format!(
                "comments: at most {MAX_PER_TARGET} per item"
            )));
        }
        let row = sqlx::query(&format!(
            "INSERT INTO tm_comments (id, threat_model_id, {}, body, author, assignee)
             VALUES ($1, $2, $3, $4, $5, $6) RETURNING {COLUMNS}",
            kind.column()
        ))
        .bind(Uuid::new_v4())
        .bind(tm)
        .bind(target)
        .bind(body)
        .bind(author)
        .bind(assignee)
        .fetch_one(&mut *tx)
        .await?;
        let c = comment(&row)?;
        tx.commit().await?;
        Ok(c)
    }

    /// One comment of a threat model.
    pub async fn get_comment(&self, tm: Uuid, id: Uuid) -> Result<Comment> {
        let row = sqlx::query(&format!(
            "SELECT {COLUMNS} FROM tm_comments WHERE id = $1 AND threat_model_id = $2"
        ))
        .bind(id)
        .bind(tm)
        .fetch_optional(&self.pool)
        .await?
        .ok_or(StorageError::NotFound("comment"))?;
        comment(&row)
    }

    /// Changes a comment (text, assignee, resolved).
    pub async fn update_comment(
        &self,
        tm: Uuid,
        id: Uuid,
        patch: &CommentPatch,
        by: Option<&str>,
    ) -> Result<Comment> {
        let current = self.get_comment(tm, id).await?;
        let body = patch.body.as_deref().unwrap_or(&current.body);
        let assignee = match &patch.assignee {
            Some(a) => a.as_deref(),
            None => current.assignee.as_deref(),
        };
        let (resolved_at, resolved_by) = match patch.resolved {
            Some(true) if current.resolved_at.is_none() => {
                (Some(Utc::now()), by.map(str::to_owned))
            }
            Some(false) => (None, None),
            _ => (current.resolved_at, current.resolved_by.clone()),
        };
        let row = sqlx::query(&format!(
            "UPDATE tm_comments SET body = $3, assignee = $4, resolved_at = $5, resolved_by = $6,
                 updated_at = now()
             WHERE id = $1 AND threat_model_id = $2 RETURNING {COLUMNS}"
        ))
        .bind(id)
        .bind(tm)
        .bind(body)
        .bind(assignee)
        .bind(resolved_at)
        .bind(resolved_by)
        .fetch_optional(&self.pool)
        .await?
        .ok_or(StorageError::NotFound("comment"))?;
        comment(&row)
    }

    /// Deletes a comment.
    pub async fn delete_comment(&self, tm: Uuid, id: Uuid) -> Result<()> {
        let done = sqlx::query("DELETE FROM tm_comments WHERE id = $1 AND threat_model_id = $2")
            .bind(id)
            .bind(tm)
            .execute(&self.pool)
            .await?;
        if done.rows_affected() == 0 {
            return Err(StorageError::NotFound("comment"));
        }
        Ok(())
    }
}
