//! Requirement catalogues of a tenant and their mapping to a threat model (ADR 0052).

use sqlx::postgres::PgRow;
use sqlx::Row;
use tm_domain::threat::requirements::NewItem;
use uuid::Uuid;

use crate::{Result, StorageError, Store};

/// A catalogue without its items.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Catalog {
    pub id: Uuid,
    pub name: String,
    pub standard: String,
    /// `requirements` or `benchmark`.
    pub kind: String,
    pub version: Option<String>,
    pub item_count: i64,
}

/// An item of a catalogue.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Item {
    pub id: Uuid,
    pub reference: String,
    pub text: String,
    pub level: Option<i32>,
    pub component_types: Vec<String>,
}

/// An item with the mapping of one threat model; `status` is `open` where nothing was recorded.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Mapped {
    pub catalog_id: Uuid,
    pub catalog_name: String,
    pub standard: String,
    pub kind: String,
    pub item: Item,
    pub status: String,
    pub note: Option<String>,
    pub threat_ids: Vec<Uuid>,
    pub control_ids: Vec<Uuid>,
}

fn catalog(r: &PgRow) -> Result<Catalog> {
    Ok(Catalog {
        id: r.try_get("id")?,
        name: r.try_get("name")?,
        standard: r.try_get("standard")?,
        kind: r.try_get("kind")?,
        version: r.try_get("version")?,
        item_count: r.try_get("item_count")?,
    })
}

fn item(r: &PgRow) -> Result<Item> {
    Ok(Item {
        id: r.try_get("id")?,
        reference: r.try_get("ref")?,
        text: r.try_get("text")?,
        level: r.try_get("level")?,
        component_types: r.try_get("component_types")?,
    })
}

const CATALOG_SELECT: &str =
    "SELECT c.*, (SELECT count(*) FROM requirement_items i WHERE i.catalog_id = c.id) AS item_count
     FROM requirement_catalogs c";

impl Store {
    /// The catalogues of a tenant, by name.
    pub async fn list_catalogs(&self, tenant: &str) -> Result<Vec<Catalog>> {
        let rows = sqlx::query(&format!(
            "{CATALOG_SELECT} WHERE c.tenant_id = $1 ORDER BY lower(c.name), c.id"
        ))
        .bind(tenant)
        .fetch_all(&self.pool)
        .await?;
        rows.iter().map(catalog).collect()
    }

    /// One catalogue of the tenant, `NotFound` for one of another tenant.
    pub async fn get_catalog(&self, tenant: &str, id: Uuid) -> Result<(Catalog, Vec<Item>)> {
        let row = sqlx::query(&format!(
            "{CATALOG_SELECT} WHERE c.id = $1 AND c.tenant_id = $2"
        ))
        .bind(id)
        .bind(tenant)
        .fetch_optional(&self.pool)
        .await?
        .ok_or(StorageError::NotFound("catalogue"))?;
        let items =
            sqlx::query("SELECT * FROM requirement_items WHERE catalog_id = $1 ORDER BY position")
                .bind(id)
                .fetch_all(&self.pool)
                .await?;
        Ok((
            catalog(&row)?,
            items.iter().map(item).collect::<Result<_>>()?,
        ))
    }

    /// Creates a catalogue with its items.
    #[allow(clippy::too_many_arguments)]
    pub async fn create_catalog(
        &self,
        tenant: &str,
        name: &str,
        standard: &str,
        kind: &str,
        version: Option<&str>,
        items: &[NewItem],
        by: Option<&str>,
    ) -> Result<Uuid> {
        let mut tx = self.pool.begin().await?;
        let id = Uuid::new_v4();
        sqlx::query(
            "INSERT INTO requirement_catalogs (id, tenant_id, name, standard, kind, version, created_by)
             VALUES ($1, $2, $3, $4, $5, $6, $7)",
        )
        .bind(id)
        .bind(tenant)
        .bind(name)
        .bind(standard)
        .bind(kind)
        .bind(version)
        .bind(by)
        .execute(&mut *tx)
        .await?;
        insert_items(&mut tx, id, items, 0).await?;
        tx.commit().await?;
        Ok(id)
    }

    /// Adds items to a catalogue; an existing reference gets the new text, level and types. Returns the
    /// number of items in the catalogue afterwards.
    pub async fn import_items(&self, tenant: &str, id: Uuid, items: &[NewItem]) -> Result<i64> {
        let mut tx = self.pool.begin().await?;
        let owned: bool = sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM requirement_catalogs WHERE id = $1 AND tenant_id = $2)",
        )
        .bind(id)
        .bind(tenant)
        .fetch_one(&mut *tx)
        .await?;
        if !owned {
            return Err(StorageError::NotFound("catalogue"));
        }
        let start: i32 = sqlx::query_scalar(
            "SELECT coalesce(max(position) + 1, 0) FROM requirement_items WHERE catalog_id = $1",
        )
        .bind(id)
        .fetch_one(&mut *tx)
        .await?;
        insert_items(&mut tx, id, items, start).await?;
        let n: i64 =
            sqlx::query_scalar("SELECT count(*) FROM requirement_items WHERE catalog_id = $1")
                .bind(id)
                .fetch_one(&mut *tx)
                .await?;
        if n > tm_domain::threat::requirements::MAX_ITEMS as i64 {
            return Err(StorageError::Invalid(format!(
                "a catalogue holds at most {} items",
                tm_domain::threat::requirements::MAX_ITEMS
            )));
        }
        tx.commit().await?;
        Ok(n)
    }

    /// Deletes a catalogue of the tenant with its items and mappings.
    pub async fn delete_catalog(&self, tenant: &str, id: Uuid) -> Result<()> {
        let done = sqlx::query("DELETE FROM requirement_catalogs WHERE id = $1 AND tenant_id = $2")
            .bind(id)
            .bind(tenant)
            .execute(&self.pool)
            .await?;
        if done.rows_affected() == 0 {
            return Err(StorageError::NotFound("catalogue"));
        }
        Ok(())
    }

    /// Every item of the tenant's catalogues with the mapping of a threat model.
    pub async fn list_requirement_map(&self, tenant: &str, tm: Uuid) -> Result<Vec<Mapped>> {
        let rows = sqlx::query(
            "SELECT c.id AS catalog_id, c.name AS catalog_name, c.standard, c.kind,
                    i.id, i.ref, i.text, i.level, i.component_types,
                    coalesce(m.status, 'open') AS status, m.note,
                    coalesce(m.threat_ids, '{}') AS threat_ids, coalesce(m.control_ids, '{}') AS control_ids
             FROM requirement_catalogs c
             JOIN requirement_items i ON i.catalog_id = c.id
             LEFT JOIN tm_requirement_map m ON m.item_id = i.id AND m.threat_model_id = $2
             WHERE c.tenant_id = $1
             ORDER BY lower(c.name), c.id, i.position",
        )
        .bind(tenant)
        .bind(tm)
        .fetch_all(&self.pool)
        .await?;
        rows.iter()
            .map(|r| {
                Ok(Mapped {
                    catalog_id: r.try_get("catalog_id")?,
                    catalog_name: r.try_get("catalog_name")?,
                    standard: r.try_get("standard")?,
                    kind: r.try_get("kind")?,
                    item: item(r)?,
                    status: r.try_get("status")?,
                    note: r.try_get("note")?,
                    threat_ids: r.try_get("threat_ids")?,
                    control_ids: r.try_get("control_ids")?,
                })
            })
            .collect()
    }

    /// Records the mapping of one item. The item must be in a catalogue of the tenant, and every
    /// threat and control must belong to the threat model (`NotFound` otherwise).
    #[allow(clippy::too_many_arguments)]
    pub async fn set_requirement_map(
        &self,
        tenant: &str,
        tm: Uuid,
        item_id: Uuid,
        status: &str,
        note: Option<&str>,
        threat_ids: &[Uuid],
        control_ids: &[Uuid],
        by: Option<&str>,
    ) -> Result<()> {
        let owned: bool = sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM requirement_items i
                JOIN requirement_catalogs c ON c.id = i.catalog_id
                WHERE i.id = $1 AND c.tenant_id = $2)",
        )
        .bind(item_id)
        .bind(tenant)
        .fetch_one(&self.pool)
        .await?;
        if !owned {
            return Err(StorageError::NotFound("requirement"));
        }
        for (table, ids, label) in [
            ("tm_threats", threat_ids, "threat"),
            ("tm_controls", control_ids, "control"),
        ] {
            let found: i64 = sqlx::query_scalar(&format!(
                "SELECT count(*) FROM {table} WHERE threat_model_id = $1 AND id = ANY($2)"
            ))
            .bind(tm)
            .bind(ids)
            .fetch_one(&self.pool)
            .await?;
            if found != ids.len() as i64 {
                return Err(StorageError::NotFound(label));
            }
        }
        sqlx::query(
            "INSERT INTO tm_requirement_map (id, threat_model_id, item_id, status, note, threat_ids, control_ids, updated_by)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
             ON CONFLICT (threat_model_id, item_id) DO UPDATE
             SET status = $4, note = $5, threat_ids = $6, control_ids = $7, updated_by = $8, updated_at = now()",
        )
        .bind(Uuid::new_v4())
        .bind(tm)
        .bind(item_id)
        .bind(status)
        .bind(note)
        .bind(threat_ids)
        .bind(control_ids)
        .bind(by)
        .execute(&self.pool)
        .await?;
        Ok(())
    }
}

async fn insert_items(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    catalog: Uuid,
    items: &[NewItem],
    start: i32,
) -> Result<()> {
    for (n, it) in items.iter().enumerate() {
        sqlx::query(
            "INSERT INTO requirement_items (id, catalog_id, position, ref, text, level, component_types)
             VALUES ($1, $2, $3, $4, $5, $6, $7)
             ON CONFLICT (catalog_id, ref) DO UPDATE
             SET text = $5, level = $6, component_types = $7",
        )
        .bind(Uuid::new_v4())
        .bind(catalog)
        .bind(start + i32::try_from(n).unwrap_or(i32::MAX))
        .bind(&it.reference)
        .bind(&it.text)
        .bind(it.level)
        .bind(&it.component_types)
        .execute(&mut **tx)
        .await?;
    }
    Ok(())
}
