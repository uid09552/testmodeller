//! Controls created from patterns and the threats they were linked to (ADR 0054).

use std::collections::HashSet;

use sqlx::Row;
use tm_domain::threat::{patterns::Pattern, ControlFields, ControlStatus};
use uuid::Uuid;

use crate::{Result, StorageError, Store};

/// A control that came from a pattern.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PatternControl {
    pub control_id: Uuid,
    pub pattern_key: String,
    pub component_ids: Vec<Uuid>,
}

impl Store {
    /// The controls of the threat model that came from a pattern.
    pub async fn list_pattern_controls(&self, tm: Uuid) -> Result<Vec<PatternControl>> {
        let rows = sqlx::query(
            "SELECT p.control_id, p.pattern_key,
                    coalesce(array_agg(cc.component_id) FILTER (WHERE cc.component_id IS NOT NULL), '{}') AS components
             FROM tm_control_patterns p
             JOIN tm_controls c ON c.id = p.control_id
             LEFT JOIN tm_control_components cc ON cc.control_id = p.control_id
             WHERE c.threat_model_id = $1
             GROUP BY p.control_id, p.pattern_key, c.number ORDER BY c.number",
        )
        .bind(tm)
        .fetch_all(&self.pool)
        .await?;
        rows.iter()
            .map(|r| {
                Ok(PatternControl {
                    control_id: r.try_get("control_id")?,
                    pattern_key: r.try_get("pattern_key")?,
                    component_ids: r.try_get("components")?,
                })
            })
            .collect()
    }

    /// `(pattern key, threat id)` pairs already linked to a control of that pattern on the component.
    pub async fn linked_pattern_threats(
        &self,
        tm: Uuid,
        component: Uuid,
    ) -> Result<HashSet<(String, Uuid)>> {
        let rows = sqlx::query(
            "SELECT p.pattern_key, l.threat_id FROM tm_control_patterns p
             JOIN tm_controls c ON c.id = p.control_id AND c.threat_model_id = $1
             JOIN tm_control_components cc ON cc.control_id = p.control_id AND cc.component_id = $2
             JOIN tm_threat_controls l ON l.control_id = p.control_id",
        )
        .bind(tm)
        .bind(component)
        .fetch_all(&self.pool)
        .await?;
        rows.iter()
            .map(|r| Ok((r.try_get("pattern_key")?, r.try_get("threat_id")?)))
            .collect()
    }

    /// Links a threat on a component to the control of a pattern on that component, creating the control (planned)
    /// the first time. Returns the control and whether it was created. The component and the threat must be in
    /// the threat model and the threat must target the component (`NotFound` otherwise). No rating changes.
    pub async fn accept_pattern(
        &self,
        tm: Uuid,
        component: Uuid,
        pattern: &Pattern,
        threat: Uuid,
    ) -> Result<(Uuid, bool)> {
        let mut tx = self.pool.begin().await?;
        let has_component: bool = sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM tm_components WHERE id = $1 AND threat_model_id = $2)",
        )
        .bind(component)
        .bind(tm)
        .fetch_one(&mut *tx)
        .await?;
        if !has_component {
            return Err(StorageError::NotFound("component"));
        }
        let targets: bool = sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM tm_threats t
                JOIN tm_threat_targets x ON x.threat_id = t.id
                WHERE t.id = $1 AND t.threat_model_id = $2 AND (x.component_id = $3 OR x.flow_id IN (
                    SELECT id FROM tm_flows WHERE threat_model_id = $2 AND (source_id = $3 OR target_id = $3))))",
        )
        .bind(threat)
        .bind(tm)
        .bind(component)
        .fetch_one(&mut *tx)
        .await?;
        if !targets {
            return Err(StorageError::NotFound("threat"));
        }
        let existing: Option<Uuid> = sqlx::query_scalar(
            "SELECT p.control_id FROM tm_control_patterns p
             JOIN tm_controls c ON c.id = p.control_id AND c.threat_model_id = $1
             JOIN tm_control_components cc ON cc.control_id = p.control_id AND cc.component_id = $3
             WHERE p.pattern_key = $2 ORDER BY c.number LIMIT 1",
        )
        .bind(tm)
        .bind(pattern.key)
        .bind(component)
        .fetch_optional(&mut *tx)
        .await?;
        let (id, created) = match existing {
            Some(id) => {
                sqlx::query(
                    "INSERT INTO tm_threat_controls (threat_id, control_id, position)
                     SELECT $1, $2, COALESCE(max(position) + 1, 0) FROM tm_threat_controls WHERE threat_id = $1
                     ON CONFLICT DO NOTHING",
                )
                .bind(threat)
                .bind(id)
                .execute(&mut *tx)
                .await?;
                (id, false)
            }
            None => {
                let fields = ControlFields {
                    name: pattern.name.to_owned(),
                    description: Some(pattern.description.to_owned()),
                    control_type: pattern.control_type,
                    category: pattern.category,
                    status: ControlStatus::Planned,
                    owner: None,
                    acceptance_criteria: None,
                    review_by: None,
                    component_ids: vec![component],
                    threat_ids: vec![threat],
                };
                let id = Self::insert_control(&mut tx, tm, &fields).await?;
                sqlx::query(
                    "INSERT INTO tm_control_patterns (control_id, pattern_key) VALUES ($1, $2)",
                )
                .bind(id)
                .bind(pattern.key)
                .execute(&mut *tx)
                .await?;
                (id, true)
            }
        };
        tx.commit().await?;
        Ok((id, created))
    }
}
