//! Test cases and their assignments to model states and transitions (FR-005, FR-006, FR-022).

use std::collections::{HashMap, HashSet};

use sqlx::postgres::PgRow;
use sqlx::types::Json;
use sqlx::{PgConnection, Row};
use tm_domain::links::backlog_key;
use tm_domain::{
    Assignment, AssignmentTarget, DataTable, Origin, TestCase, TestCaseData, TestCaseStatus,
    TestStep,
};
use uuid::Uuid;

use crate::results::latest_results;
use crate::{
    audit, into_page, keyset, missing_or_conflict, parse_col, parse_opt_col, Page, PageRequest,
    Result, StorageError, Store,
};

/// Most test cases one tenant may hold (ADR 0069).
pub const MAX_TEST_CASES_PER_TENANT: i64 = 100_000;

/// Assignment to create; the test case is implied by context.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct NewAssignment {
    /// Model containing the target.
    pub model_id: Uuid,
    /// State or transition.
    pub target: AssignmentTarget,
    /// Optional 1-based test step.
    pub step_order: Option<i32>,
}

/// Filters for listing test cases of a feature.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct TestCaseFilter {
    /// Only test cases assigned somewhere in this model.
    pub model_id: Option<Uuid>,
    /// Only this status.
    pub status: Option<TestCaseStatus>,
    /// Only this origin.
    pub origin: Option<Origin>,
    /// Only test cases without assignments.
    pub unassigned: bool,
}

fn test_case(row: &PgRow) -> Result<TestCase, sqlx::Error> {
    let steps: Json<Vec<TestStep>> = row.try_get("steps")?;
    Ok(TestCase {
        audit: audit(row)?,
        feature_id: row.try_get("feature_id")?,
        data: TestCaseData {
            name: row.try_get("name")?,
            description: row.try_get("description")?,
            preconditions: row.try_get("preconditions")?,
            priority: parse_opt_col(row, "priority")?,
            status: parse_col(row, "status")?,
            tags: row.try_get("tags")?,
            steps: steps.0,
            implementation_url: row.try_get("implementation_url")?,
            backlog_url: row.try_get("backlog_url")?,
            data_table: row
                .try_get::<Option<Json<DataTable>>, _>("data_table")?
                .map(|j| j.0),
        },
        origin: parse_col(row, "origin")?,
        generated_from_model_id: row.try_get("generated_from_model_id")?,
        assignments: Vec::new(),
        last_result: None,
        threat_ids: Vec::new(),
    })
}

fn assignment(row: &PgRow) -> Result<Assignment, sqlx::Error> {
    let state: Option<Uuid> = row.try_get("state_id")?;
    let transition: Option<Uuid> = row.try_get("transition_id")?;
    let target = match (state, transition) {
        (Some(s), _) => AssignmentTarget::State(s),
        (None, Some(t)) => AssignmentTarget::Transition(t),
        (None, None) => {
            return Err(sqlx::Error::ColumnDecode {
                index: "state_id".into(),
                source: "assignment without target".into(),
            })
        }
    };
    Ok(Assignment {
        test_case_id: row.try_get("test_case_id")?,
        model_id: row.try_get("model_id")?,
        target,
        step_order: row.try_get("step_order")?,
    })
}

fn target_ids(target: AssignmentTarget) -> (Option<Uuid>, Option<Uuid>) {
    match target {
        AssignmentTarget::State(s) => (Some(s), None),
        AssignmentTarget::Transition(t) => (None, Some(t)),
    }
}

/// Grouping key of a backlog link, stored beside it.
fn key_of(url: &Option<String>) -> Option<String> {
    url.as_deref().and_then(backlog_key)
}

/// Normalizes step order to 1..n in list order.
fn numbered(steps: &[TestStep]) -> Vec<TestStep> {
    steps
        .iter()
        .enumerate()
        .map(|(i, s)| TestStep {
            order: i as i32 + 1,
            ..s.clone()
        })
        .collect()
}

async fn attach_assignments(conn: &mut PgConnection, cases: &mut [TestCase]) -> Result<()> {
    let ids: Vec<Uuid> = cases.iter().map(|c| c.audit.id).collect();
    let rows = sqlx::query(
        "SELECT * FROM assignments WHERE test_case_id = ANY($1) ORDER BY created_at, step_order",
    )
    .bind(&ids)
    .fetch_all(&mut *conn)
    .await?;
    let mut by_case: HashMap<Uuid, Vec<Assignment>> = HashMap::new();
    for row in &rows {
        let a = assignment(row)?;
        by_case.entry(a.test_case_id).or_default().push(a);
    }
    let mut latest = latest_results(conn, &ids).await?;
    let mut threats: HashMap<Uuid, Vec<Uuid>> = HashMap::new();
    for row in sqlx::query(
        "SELECT test_case_id, threat_id FROM test_case_threats WHERE test_case_id = ANY($1)
         ORDER BY created_at, threat_id",
    )
    .bind(&ids)
    .fetch_all(&mut *conn)
    .await?
    {
        threats
            .entry(row.try_get("test_case_id")?)
            .or_default()
            .push(row.try_get("threat_id")?);
    }
    for c in cases {
        c.assignments = by_case.remove(&c.audit.id).unwrap_or_default();
        c.last_result = latest.remove(&c.audit.id);
        c.threat_ids = threats.remove(&c.audit.id).unwrap_or_default();
    }
    Ok(())
}

/// Replaces the threats a test case covers (ADR 0016). Every threat must
/// belong to the threat model of the feature's project (422 otherwise).
pub(crate) async fn write_threats(
    conn: &mut PgConnection,
    test_case_id: Uuid,
    feature_id: Uuid,
    threats: &[Uuid],
) -> Result<()> {
    let mut unique: Vec<Uuid> = Vec::with_capacity(threats.len());
    for t in threats {
        if !unique.contains(t) {
            unique.push(*t);
        }
    }
    if !unique.is_empty() {
        let found: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM tm_threats t
             JOIN threat_models m ON m.id = t.threat_model_id
             JOIN components c ON c.project_id = m.project_id
             JOIN features f ON f.component_id = c.id
             WHERE f.id = $1 AND t.id = ANY($2)",
        )
        .bind(feature_id)
        .bind(&unique)
        .fetch_one(&mut *conn)
        .await?;
        if found != unique.len() as i64 {
            return Err(StorageError::Invalid(
                "threatIds: every threat must belong to this project's threat model".into(),
            ));
        }
    }
    sqlx::query("DELETE FROM test_case_threats WHERE test_case_id = $1")
        .bind(test_case_id)
        .execute(&mut *conn)
        .await?;
    // One statement, with a timestamp per position so the order is kept.
    sqlx::query(
        "INSERT INTO test_case_threats (test_case_id, threat_id, created_at)
         SELECT $1, t, now() + (n * interval '1 microsecond')
         FROM unnest($2::uuid[]) WITH ORDINALITY AS u(t, n)",
    )
    .bind(test_case_id)
    .bind(&unique)
    .execute(&mut *conn)
    .await?;
    Ok(())
}

pub(crate) async fn load_test_case(conn: &mut PgConnection, id: Uuid) -> Result<TestCase> {
    let row = sqlx::query("SELECT * FROM test_cases WHERE id = $1")
        .bind(id)
        .fetch_optional(&mut *conn)
        .await?
        .ok_or(StorageError::NotFound("test case"))?;
    let mut cases = vec![test_case(&row)?];
    attach_assignments(conn, &mut cases).await?;
    Ok(cases.remove(0))
}

/// Checks that every target belongs to its model and every model to `feature_id` (422 otherwise).
async fn validate_assignments(
    conn: &mut PgConnection,
    feature_id: Uuid,
    step_count: usize,
    assignments: &[NewAssignment],
) -> Result<()> {
    if assignments.is_empty() {
        return Ok(());
    }
    let model_ids: Vec<Uuid> = assignments.iter().map(|a| a.model_id).collect();
    let model_features: HashMap<Uuid, Uuid> =
        sqlx::query("SELECT id, feature_id FROM models WHERE id = ANY($1)")
            .bind(&model_ids)
            .fetch_all(&mut *conn)
            .await?
            .iter()
            .map(|r| Ok((r.try_get("id")?, r.try_get("feature_id")?)))
            .collect::<Result<_, sqlx::Error>>()?;
    let (states, transitions): (Vec<_>, Vec<_>) =
        assignments.iter().map(|a| target_ids(a.target)).unzip();
    let states: Vec<Uuid> = states.into_iter().flatten().collect();
    let transitions: Vec<Uuid> = transitions.into_iter().flatten().collect();
    let element_models: HashMap<Uuid, Uuid> = sqlx::query(
        "SELECT id, model_id FROM states WHERE id = ANY($1)
         UNION ALL SELECT id, model_id FROM transitions WHERE id = ANY($2)",
    )
    .bind(&states)
    .bind(&transitions)
    .fetch_all(&mut *conn)
    .await?
    .iter()
    .map(|r| Ok((r.try_get("id")?, r.try_get("model_id")?)))
    .collect::<Result<_, sqlx::Error>>()?;

    for a in assignments {
        if model_features.get(&a.model_id) != Some(&feature_id) {
            return Err(StorageError::Invalid(format!(
                "model {} does not belong to the test case's feature",
                a.model_id
            )));
        }
        let (kind, id) = match a.target {
            AssignmentTarget::State(id) => ("state", id),
            AssignmentTarget::Transition(id) => ("transition", id),
        };
        if element_models.get(&id) != Some(&a.model_id) {
            return Err(StorageError::Invalid(format!(
                "{kind} {id} does not belong to model {}",
                a.model_id
            )));
        }
        if let Some(order) = a.step_order {
            if order < 1 || order as usize > step_count {
                return Err(StorageError::Invalid(format!(
                    "stepOrder {order} is outside the test case's {step_count} steps"
                )));
            }
        }
    }
    Ok(())
}

async fn write_assignments(
    conn: &mut PgConnection,
    test_case_id: Uuid,
    assignments: &[NewAssignment],
) -> Result<()> {
    sqlx::query("DELETE FROM assignments WHERE test_case_id = $1")
        .bind(test_case_id)
        .execute(&mut *conn)
        .await?;
    insert_assignments(conn, test_case_id, assignments).await
}

async fn insert_assignments(
    conn: &mut PgConnection,
    test_case_id: Uuid,
    assignments: &[NewAssignment],
) -> Result<()> {
    if assignments.is_empty() {
        return Ok(());
    }
    let models: Vec<Uuid> = assignments.iter().map(|a| a.model_id).collect();
    let (states, transitions): (Vec<Option<Uuid>>, Vec<Option<Uuid>>) =
        assignments.iter().map(|a| target_ids(a.target)).unzip();
    let orders: Vec<Option<i32>> = assignments.iter().map(|a| a.step_order).collect();
    sqlx::query(
        "INSERT INTO assignments (test_case_id, model_id, state_id, transition_id, step_order)
         SELECT $1, u.m, u.s, u.t, u.o
         FROM UNNEST($2::uuid[], $3::uuid[], $4::uuid[], $5::int4[]) AS u(m, s, t, o)
         ON CONFLICT DO NOTHING",
    )
    .bind(test_case_id)
    .bind(&models)
    .bind(&states)
    .bind(&transitions)
    .bind(&orders)
    .execute(&mut *conn)
    .await?;
    Ok(())
}

/// Inserts a test case with validated assignments.
pub(crate) async fn insert_test_case(
    conn: &mut PgConnection,
    feature_id: Uuid,
    data: &TestCaseData,
    origin: Origin,
    generated_from_model_id: Option<Uuid>,
    assignments: &[NewAssignment],
) -> Result<Uuid> {
    let exists = sqlx::query("SELECT 1 FROM features WHERE id = $1")
        .bind(feature_id)
        .fetch_optional(&mut *conn)
        .await?;
    if exists.is_none() {
        return Err(StorageError::NotFound("feature"));
    }
    validate_assignments(conn, feature_id, data.steps.len(), assignments).await?;
    let tenant: String = sqlx::query_scalar(
        "SELECT p.tenant_id FROM features f JOIN components c ON c.id = f.component_id
           JOIN projects p ON p.id = c.project_id WHERE f.id = $1",
    )
    .bind(feature_id)
    .fetch_one(&mut *conn)
    .await?;
    let used: Option<i64> =
        sqlx::query_scalar("SELECT n FROM tenant_test_case_counts WHERE tenant_id = $1")
            .bind(&tenant)
            .fetch_optional(&mut *conn)
            .await?;
    if used.unwrap_or(0) >= MAX_TEST_CASES_PER_TENANT {
        return Err(StorageError::Conflict(format!(
            "The limit of {MAX_TEST_CASES_PER_TENANT} test cases per tenant is reached. Delete test cases you no longer need."
        )));
    }
    let id = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO test_cases (id, tenant_id, feature_id, name, description, preconditions, priority,
             status, tags, origin, generated_from_model_id, steps,
             implementation_url, backlog_url, backlog_key, data_table)
         VALUES ($1, $15, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $16)",
    )
    .bind(id)
    .bind(feature_id)
    .bind(&data.name)
    .bind(&data.description)
    .bind(&data.preconditions)
    .bind(data.priority.map(|p| p.as_str()))
    .bind(data.status.as_str())
    .bind(&data.tags)
    .bind(origin.as_str())
    .bind(generated_from_model_id)
    .bind(Json(numbered(&data.steps)))
    .bind(&data.implementation_url)
    .bind(&data.backlog_url)
    .bind(key_of(&data.backlog_url))
    .bind(&tenant)
    .bind(data.data_table.as_ref().map(Json))
    .execute(&mut *conn)
    .await?;
    insert_assignments(conn, id, assignments).await?;
    Ok(id)
}

/// Filters of the tenant-wide test case list (ADR 0069, 0070). An empty list means "any"; the values of one
/// list are alternatives (OR), the lists together are all required (AND). Ids are checked against the tenant
/// by the handler.
#[derive(Debug, Clone, Default)]
pub struct TenantTestFilter {
    /// Only test cases of these projects.
    pub project_ids: Vec<Uuid>,
    /// Only test cases of these components.
    pub component_ids: Vec<Uuid>,
    /// Only test cases of these features.
    pub feature_ids: Vec<Uuid>,
    /// Only test cases assigned somewhere in this model.
    pub model_id: Option<Uuid>,
    /// Only these statuses.
    pub statuses: Vec<String>,
    /// Only these origins.
    pub origins: Vec<String>,
    /// Only these categories (`unit`, `integration`, `feature`; a test case without a tag is `feature`).
    pub categories: Vec<String>,
    /// Only these types (`positive`, `negative`; a test case without the tag is `positive`).
    pub polarities: Vec<String>,
    /// Link kinds: `azure-devops`, `other-link`, `none`, `implemented`, `unimplemented` or `backlog`.
    pub links: Vec<String>,
    /// Text in the name, description, preconditions or tags, or a number (`TC-12`).
    pub q: Option<String>,
}

/// A field a facet or a group counts test cases by (ADR 0070).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TestField {
    /// Project of the feature.
    Project,
    /// Component of the feature.
    Component,
    /// Feature.
    Feature,
    /// Status.
    Status,
    /// Origin.
    Origin,
    /// Category (the tag `unit`, `integration` or `feature`).
    Category,
    /// Type (positive or negative).
    Polarity,
    /// Link kind (Azure DevOps, other, none).
    Links,
}

/// One value of a facet or group with the number of test cases that have it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TestValueCount {
    /// The value to filter by.
    pub key: String,
    /// What to show.
    pub label: String,
    /// Number of matching test cases.
    pub count: i64,
}

/// Sort of the tenant-wide list.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum TenantTestSort {
    /// By number (the default).
    #[default]
    Number,
    /// By name.
    Name,
    /// By status.
    Status,
    /// By last change.
    Updated,
    /// By origin.
    Origin,
    /// By type.
    Type,
    /// By category.
    Category,
}

const CATEGORY_SQL: &str = "(CASE WHEN 'unit' = ANY (t.tags) THEN 'unit'
    WHEN 'integration' = ANY (t.tags) THEN 'integration' ELSE 'feature' END)";
const POLARITY_SQL: &str =
    "(CASE WHEN 'negative' = ANY (t.tags) THEN 'negative' ELSE 'positive' END)";
/// Azure DevOps Services (`dev.azure.com`, `*.visualstudio.com`) work item or repository links.
const LINKS_SQL: &str = "(CASE
    WHEN coalesce(t.backlog_url, '') ~* '^https?://([^/]*[.])?(dev[.]azure[.]com|visualstudio[.]com)(/|$)'
      OR coalesce(t.implementation_url, '') ~* '^https?://([^/]*[.])?(dev[.]azure[.]com|visualstudio[.]com)(/|$)'
         THEN 'azure-devops'
    WHEN coalesce(t.backlog_url, '') <> '' OR coalesce(t.implementation_url, '') <> '' THEN 'other-link'
    ELSE 'none' END)";

fn value_label(field: TestField, key: &str) -> String {
    match (field, key) {
        (TestField::Links, "azure-devops") => "Azure DevOps".into(),
        (TestField::Links, "other-link") => "Other link".into(),
        (TestField::Links, "none") => "No link".into(),
        _ => {
            let mut c = key.chars();
            c.next()
                .map(|f| f.to_uppercase().collect::<String>() + c.as_str())
                .unwrap_or_default()
        }
    }
}

/// One row of the tenant-wide list: the test case with where it lives.
#[derive(Debug, Clone)]
pub struct TenantTestRow {
    /// Stable number, shown as `TC-n`.
    pub number: i64,
    /// The test case with assignments and latest result.
    pub test_case: TestCase,
    /// Project.
    pub project_id: Uuid,
    /// Project name.
    pub project_name: String,
    /// Component.
    pub component_id: Uuid,
    /// Component name.
    pub component_name: String,
    /// Feature name.
    pub feature_name: String,
    /// Model of the first state assignment.
    pub model_id: Option<Uuid>,
    /// Name of that model.
    pub model_name: Option<String>,
    /// State of the first state assignment.
    pub state_id: Option<Uuid>,
    /// Name of that state.
    pub state_name: Option<String>,
}

/// A page of the tenant-wide list with the number of matches.
#[derive(Debug, Clone)]
pub struct TenantTestPage {
    /// Rows of this page.
    pub items: Vec<TenantTestRow>,
    /// Number of test cases matching the filter.
    pub total: i64,
}

/// The WHERE clause of the tenant-wide list: `$1` tenant, `$2` projects, `$3` components, `$4` features, `$5` model,
/// `$6` statuses, `$7` origins, `$8` categories, `$9` types, `$10` links, `$11` text pattern, `$12` number.
/// `skip` leaves out the clause of one field (for the values of its own column filter).
fn tenant_where(skip: Option<TestField>) -> String {
    let mut parts = vec!["t.tenant_id = $1".to_owned()];
    let mut add = |field: Option<TestField>, clause: String| {
        if field.is_none() || field != skip {
            parts.push(clause);
        }
    };
    add(
        Some(TestField::Project),
        "(cardinality($2::uuid[]) = 0 OR t.feature_id IN (SELECT f.id FROM features f
              JOIN components c ON c.id = f.component_id WHERE c.project_id = ANY ($2)))"
            .into(),
    );
    add(
        Some(TestField::Component),
        "(cardinality($3::uuid[]) = 0 OR t.feature_id IN (SELECT id FROM features WHERE component_id = ANY ($3)))"
            .into(),
    );
    add(
        Some(TestField::Feature),
        "(cardinality($4::uuid[]) = 0 OR t.feature_id = ANY ($4))".into(),
    );
    add(
        None,
        "($5::uuid IS NULL OR EXISTS (SELECT 1 FROM assignments a
              WHERE a.test_case_id = t.id AND a.model_id = $5))"
            .into(),
    );
    add(
        Some(TestField::Status),
        "(cardinality($6::text[]) = 0 OR t.status = ANY ($6))".into(),
    );
    add(
        Some(TestField::Origin),
        "(cardinality($7::text[]) = 0 OR t.origin = ANY ($7))".into(),
    );
    add(
        Some(TestField::Category),
        format!("(cardinality($8::text[]) = 0 OR {CATEGORY_SQL} = ANY ($8))"),
    );
    add(
        Some(TestField::Polarity),
        format!("(cardinality($9::text[]) = 0 OR {POLARITY_SQL} = ANY ($9))"),
    );
    add(
        Some(TestField::Links),
        format!(
            "(cardinality($10::text[]) = 0 OR {LINKS_SQL} = ANY ($10)
               OR ('implemented' = ANY ($10) AND coalesce(t.implementation_url, '') <> '')
               OR ('unimplemented' = ANY ($10) AND coalesce(t.implementation_url, '') = '')
               OR ('backlog' = ANY ($10) AND coalesce(t.backlog_url, '') <> ''))"
        ),
    );
    add(
        None,
        "(($11::text IS NULL AND $12::bigint IS NULL)
          OR ($12::bigint IS NOT NULL AND t.number = $12)
          OR ($11::text IS NOT NULL AND (t.name ILIKE $11 OR t.description ILIKE $11
               OR t.preconditions ILIKE $11 OR array_to_string(t.tags, ' ') ILIKE $11)))"
            .into(),
    );
    parts.join("\n AND ")
}

/// Binds the twelve parameters of [`tenant_where`].
fn bind_tenant_filter<'q, Q>(q: Q, tenant: &'q str, f: &'q TenantTestFilter) -> Q
where
    Q: TenantBind<'q>,
{
    q.bind_filter(tenant, f)
}

trait TenantBind<'q>: Sized {
    fn bind_filter(self, tenant: &'q str, f: &'q TenantTestFilter) -> Self;
}

fn number_of(f: &TenantTestFilter) -> Option<i64> {
    f.q.as_deref()
        .map(|q| {
            q.trim()
                .trim_start_matches(|c: char| c.is_ascii_alphabetic() || c == '-')
        })
        .and_then(|d| d.parse::<i64>().ok())
}

fn like_of(f: &TenantTestFilter) -> Option<String> {
    f.q.as_deref()
        .filter(|q| !q.trim().is_empty())
        .map(|q| like_pattern(q.trim()))
}

macro_rules! impl_tenant_bind {
    ($($ty:ty),*) => {$(
        impl<'q> TenantBind<'q> for $ty {
            fn bind_filter(self, tenant: &'q str, f: &'q TenantTestFilter) -> Self {
                self.bind(tenant)
                    .bind(&f.project_ids)
                    .bind(&f.component_ids)
                    .bind(&f.feature_ids)
                    .bind(f.model_id)
                    .bind(&f.statuses)
                    .bind(&f.origins)
                    .bind(&f.categories)
                    .bind(&f.polarities)
                    .bind(&f.links)
                    .bind(like_of(f))
                    .bind(number_of(f))
            }
        }
    )*};
}
impl_tenant_bind!(
    sqlx::query::Query<'q, sqlx::Postgres, sqlx::postgres::PgArguments>,
    sqlx::query::QueryScalar<'q, sqlx::Postgres, i64, sqlx::postgres::PgArguments>
);

fn like_pattern(q: &str) -> String {
    let escaped: String = q
        .chars()
        .flat_map(|c| match c {
            '\\' | '%' | '_' => vec!['\\', c],
            c => vec![c],
        })
        .collect();
    format!("%{escaped}%")
}

/// How long a deleted test case can be restored.
pub const TRASH_RETENTION_SECS: f64 = 900.0;

impl Store {
    /// Lists the test cases of a tenant with filters, sort and random access (ADR 0069).
    pub async fn list_tenant_test_cases(
        &self,
        tenant: &str,
        f: &TenantTestFilter,
        sort: TenantTestSort,
        descending: bool,
        offset: i64,
        limit: i64,
    ) -> Result<TenantTestPage> {
        let wher = tenant_where(None);
        let dir = if descending { "DESC" } else { "ASC" };
        let order = match sort {
            TenantTestSort::Number => format!("t.number {dir}"),
            TenantTestSort::Name => format!("t.name {dir}, t.number {dir}"),
            TenantTestSort::Status => format!("t.status {dir}, t.number {dir}"),
            TenantTestSort::Updated => format!("t.updated_at {dir}, t.number {dir}"),
            TenantTestSort::Origin => format!("t.origin {dir}, t.number {dir}"),
            TenantTestSort::Type => format!("{POLARITY_SQL} {dir}, t.number {dir}"),
            TenantTestSort::Category => format!("{CATEGORY_SQL} {dir}, t.number {dir}"),
        };
        let total: i64 = bind_tenant_filter(
            sqlx::query_scalar(&format!("SELECT count(*) FROM test_cases t WHERE {wher}")),
            tenant,
            f,
        )
        .fetch_one(&self.pool)
        .await?;
        let sql = format!(
            "WITH page AS (
                SELECT t.* FROM test_cases t WHERE {wher} ORDER BY {order} LIMIT $13 OFFSET $14)
             SELECT t.*, p.id AS project_id, p.name AS project_name, c.id AS component_id,
                    c.name AS component_name, f.name AS feature_name,
                    a.model_id AS a_model_id, m.name AS model_name,
                    a.state_id AS a_state_id, s.name AS state_name
               FROM page t
               JOIN features f ON f.id = t.feature_id
               JOIN components c ON c.id = f.component_id
               JOIN projects p ON p.id = c.project_id
               LEFT JOIN LATERAL (SELECT model_id, state_id FROM assignments
                                   WHERE test_case_id = t.id AND state_id IS NOT NULL
                                   ORDER BY created_at, step_order LIMIT 1) a ON true
               LEFT JOIN models m ON m.id = a.model_id
               LEFT JOIN states s ON s.id = a.state_id
              ORDER BY {order}"
        );
        let rows = bind_tenant_filter(sqlx::query(&sql), tenant, f)
            .bind(limit)
            .bind(offset)
            .fetch_all(&self.pool)
            .await?;
        let mut cases = rows.iter().map(test_case).collect::<Result<Vec<_>, _>>()?;
        let mut conn = self.pool.acquire().await?;
        attach_assignments(&mut conn, &mut cases).await?;
        let mut items = Vec::with_capacity(rows.len());
        for (row, test_case) in rows.iter().zip(cases) {
            items.push(TenantTestRow {
                number: row.try_get("number")?,
                test_case,
                project_id: row.try_get("project_id")?,
                project_name: row.try_get("project_name")?,
                component_id: row.try_get("component_id")?,
                component_name: row.try_get("component_name")?,
                feature_name: row.try_get("feature_name")?,
                model_id: row.try_get("a_model_id")?,
                model_name: row.try_get("model_name")?,
                state_id: row.try_get("a_state_id")?,
                state_name: row.try_get("state_name")?,
            });
        }
        Ok(TenantTestPage { items, total })
    }

    /// Counts the matching test cases per value of `field`: the groups of a grouped table, or, with
    /// `exclude_own`, the values of an Excel-style column filter, which ignores the filter of its own column so
    /// that the other values stay on offer (ADR 0070).
    pub async fn count_tenant_test_cases_by(
        &self,
        tenant: &str,
        f: &TenantTestFilter,
        field: TestField,
        exclude_own: bool,
    ) -> Result<Vec<TestValueCount>> {
        let wher = tenant_where(exclude_own.then_some(field));
        let (key, label, join) = match field {
            TestField::Project => (
                "p.id::text",
                "p.name",
                "JOIN features f ON f.id = t.feature_id JOIN components c ON c.id = f.component_id
                 JOIN projects p ON p.id = c.project_id",
            ),
            TestField::Component => (
                "c.id::text",
                "c.name",
                "JOIN features f ON f.id = t.feature_id JOIN components c ON c.id = f.component_id",
            ),
            TestField::Feature => (
                "f.id::text",
                "f.name",
                "JOIN features f ON f.id = t.feature_id",
            ),
            TestField::Status => ("t.status", "t.status", ""),
            TestField::Origin => ("t.origin", "t.origin", ""),
            TestField::Category => (CATEGORY_SQL, CATEGORY_SQL, ""),
            TestField::Polarity => (POLARITY_SQL, POLARITY_SQL, ""),
            TestField::Links => (LINKS_SQL, LINKS_SQL, ""),
        };
        let sql = format!(
            "SELECT {key} AS key, {label} AS label, count(*) AS n FROM test_cases t {join}
              WHERE {wher} GROUP BY 1, 2 ORDER BY 2, 1"
        );
        let rows = bind_tenant_filter(sqlx::query(&sql), tenant, f)
            .fetch_all(&self.pool)
            .await?;
        rows.iter()
            .map(|r| {
                let key: String = r.try_get("key")?;
                let label: String = r.try_get("label")?;
                let label = match field {
                    TestField::Project | TestField::Component | TestField::Feature => label,
                    _ => value_label(field, &label),
                };
                Ok(TestValueCount {
                    key,
                    label,
                    count: r.try_get("n")?,
                })
            })
            .collect::<Result<Vec<_>, sqlx::Error>>()
            .map_err(Into::into)
    }

    /// Lists the test cases assigned in a model, a page at a time (ADR 0069).
    pub async fn list_model_test_cases(
        &self,
        model_id: Uuid,
        page: PageRequest,
    ) -> Result<Page<TestCase>> {
        let (ts, id) = page.cursor_parts();
        let sql = format!(
            "SELECT t.* FROM test_cases t WHERE EXISTS (SELECT 1 FROM assignments a
                 WHERE a.test_case_id = t.id AND a.model_id = $1) AND {}
             ORDER BY created_at, id LIMIT $4",
            keyset(2, 3)
        );
        let mut conn = self.pool.acquire().await?;
        let rows = sqlx::query(&sql)
            .bind(model_id)
            .bind(ts)
            .bind(id)
            .bind(page.limit + 1)
            .fetch_all(&mut *conn)
            .await?;
        let items = rows.iter().map(test_case).collect::<Result<Vec<_>, _>>()?;
        let mut page = into_page(items, page.limit, |c| (c.audit.created_at, c.audit.id));
        attach_assignments(&mut conn, &mut page.items).await?;
        Ok(page)
    }
}

impl Store {
    /// Lists test cases of a feature.
    pub async fn list_test_cases(
        &self,
        feature_id: Uuid,
        filter: TestCaseFilter,
        page: PageRequest,
    ) -> Result<Page<TestCase>> {
        self.get_feature(feature_id).await?;
        let (ts, id) = page.cursor_parts();
        let sql = format!(
            "SELECT * FROM test_cases t WHERE feature_id = $1
               AND ($2::uuid IS NULL OR EXISTS (SELECT 1 FROM assignments a
                    WHERE a.test_case_id = t.id AND a.model_id = $2))
               AND ($3::text IS NULL OR status = $3)
               AND ($4::text IS NULL OR origin = $4)
               AND (NOT $5 OR NOT EXISTS (SELECT 1 FROM assignments a WHERE a.test_case_id = t.id))
               AND {}
             ORDER BY created_at, id LIMIT $8",
            keyset(6, 7)
        );
        let mut conn = self.pool.acquire().await?;
        let rows = sqlx::query(&sql)
            .bind(feature_id)
            .bind(filter.model_id)
            .bind(filter.status.map(|s| s.as_str()))
            .bind(filter.origin.map(|o| o.as_str()))
            .bind(filter.unassigned)
            .bind(ts)
            .bind(id)
            .bind(page.limit + 1)
            .fetch_all(&mut *conn)
            .await?;
        let items = rows.iter().map(test_case).collect::<Result<Vec<_>, _>>()?;
        let mut page = into_page(items, page.limit, |c| (c.audit.created_at, c.audit.id));
        attach_assignments(&mut conn, &mut page.items).await?;
        Ok(page)
    }

    /// Creates a test case covering `threats` (ADR 0016).
    pub async fn create_test_case(
        &self,
        feature_id: Uuid,
        data: &TestCaseData,
        origin: Origin,
        assignments: &[NewAssignment],
        threats: &[Uuid],
    ) -> Result<TestCase> {
        let mut tx = self.pool.begin().await?;
        let id = insert_test_case(&mut tx, feature_id, data, origin, None, assignments).await?;
        write_threats(&mut tx, id, feature_id, threats).await?;
        let tc = load_test_case(&mut tx, id).await?;
        tx.commit().await?;
        Ok(tc)
    }

    /// Gets a test case with assignments.
    pub async fn get_test_case(&self, id: Uuid) -> Result<TestCase> {
        let mut conn = self.pool.acquire().await?;
        load_test_case(&mut conn, id).await
    }

    /// Replaces a test case if `expected_version` matches. `assignments: None` keeps them,
    /// dropping only those that point at steps that no longer exist; `threats: None` keeps
    /// the threat links.
    pub async fn replace_test_case(
        &self,
        id: Uuid,
        expected_version: i32,
        data: &TestCaseData,
        assignments: Option<&[NewAssignment]>,
        threats: Option<&[Uuid]>,
    ) -> Result<TestCase> {
        let mut tx = self.pool.begin().await?;
        let feature_id: Option<Uuid> = sqlx::query_scalar(
            "UPDATE test_cases SET name = $3, description = $4, preconditions = $5, priority = $6,
                 status = $7, tags = $8, steps = $9, implementation_url = $10, backlog_url = $11,
                 backlog_key = $12, data_table = $13, version = version + 1, updated_at = now()
             WHERE id = $1 AND version = $2 RETURNING feature_id",
        )
        .bind(id)
        .bind(expected_version)
        .bind(&data.name)
        .bind(&data.description)
        .bind(&data.preconditions)
        .bind(data.priority.map(|p| p.as_str()))
        .bind(data.status.as_str())
        .bind(&data.tags)
        .bind(Json(numbered(&data.steps)))
        .bind(&data.implementation_url)
        .bind(&data.backlog_url)
        .bind(key_of(&data.backlog_url))
        .bind(data.data_table.as_ref().map(Json))
        .fetch_optional(&mut *tx)
        .await?;
        let Some(feature_id) = feature_id else {
            return Err(missing_or_conflict(&mut tx, "test_cases", "test case", id).await);
        };
        match assignments {
            Some(list) => {
                validate_assignments(&mut tx, feature_id, data.steps.len(), list).await?;
                write_assignments(&mut tx, id, list).await?;
            }
            None => {
                sqlx::query("DELETE FROM assignments WHERE test_case_id = $1 AND step_order > $2")
                    .bind(id)
                    .bind(data.steps.len() as i32)
                    .execute(&mut *tx)
                    .await?;
            }
        }
        if let Some(threats) = threats {
            write_threats(&mut tx, id, feature_id, threats).await?;
        }
        let tc = load_test_case(&mut tx, id).await?;
        tx.commit().await?;
        Ok(tc)
    }

    /// Deletes a test case.
    pub async fn delete_test_case(&self, id: Uuid) -> Result<()> {
        let mut tx = self.pool.begin().await?;
        // A copy for *Undo* (ADR 0074); copies older than the retention go with it.
        sqlx::query("DELETE FROM trash WHERE deleted_at < now() - make_interval(secs => $1)")
            .bind(TRASH_RETENTION_SECS)
            .execute(&mut *tx)
            .await?;
        let kept = sqlx::query(
            "INSERT INTO trash (id, tenant_id, kind, payload)
             SELECT t.id, t.tenant_id, 'test_case', jsonb_build_object(
                 'testCase', to_jsonb(t),
                 'assignments', COALESCE((SELECT jsonb_agg(to_jsonb(a)) FROM assignments a WHERE a.test_case_id = t.id), '[]'),
                 'threats', COALESCE((SELECT jsonb_agg(to_jsonb(l)) FROM test_case_threats l WHERE l.test_case_id = t.id), '[]'),
                 'results', COALESCE((SELECT jsonb_agg(to_jsonb(r)) FROM test_results r WHERE r.test_case_id = t.id), '[]'))
             FROM test_cases t WHERE t.id = $1
             ON CONFLICT (id) DO UPDATE SET payload = EXCLUDED.payload, deleted_at = now()",
        )
        .bind(id)
        .execute(&mut *tx)
        .await?;
        if kept.rows_affected() == 0 {
            return Err(StorageError::NotFound("test case"));
        }
        sqlx::query("DELETE FROM test_cases WHERE id = $1")
            .bind(id)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(())
    }

    /// Puts a deleted test case back with its id, number, assignments, threat links and results (ADR 0074).
    /// Only within the retention and only for the tenant that deleted it; links to things deleted meanwhile are
    /// left out. `NotFound` when there is no copy (never deleted, expired, another tenant's, already restored) and
    /// `Conflict` when its feature is gone.
    pub async fn restore_test_case(&self, tenant: &str, id: Uuid) -> Result<TestCase> {
        let mut tx = self.pool.begin().await?;
        let payload: Option<serde_json::Value> = sqlx::query_scalar(
            "DELETE FROM trash WHERE id = $1 AND tenant_id = $2 AND kind = 'test_case'
               AND deleted_at >= now() - make_interval(secs => $3)
             RETURNING payload",
        )
        .bind(id)
        .bind(tenant)
        .bind(TRASH_RETENTION_SECS)
        .fetch_optional(&mut *tx)
        .await?;
        let payload = payload.ok_or(StorageError::NotFound("deleted test case"))?;
        let feature_ok: bool = sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM features WHERE id = ($1::jsonb #>> '{testCase,feature_id}')::uuid)",
        )
        .bind(&payload)
        .fetch_one(&mut *tx)
        .await?;
        if !feature_ok {
            return Err(StorageError::Conflict(
                "the feature of the test case was deleted".into(),
            ));
        }
        sqlx::query(
            "INSERT INTO test_cases OVERRIDING SYSTEM VALUE
             SELECT * FROM jsonb_populate_record(NULL::test_cases, $1::jsonb -> 'testCase')",
        )
        .bind(&payload)
        .execute(&mut *tx)
        .await?;
        sqlx::query(
            "INSERT INTO assignments
             SELECT r.* FROM jsonb_array_elements($1::jsonb -> 'assignments') e,
                  LATERAL jsonb_populate_record(NULL::assignments, e) r
             WHERE EXISTS (SELECT 1 FROM models m WHERE m.id = r.model_id)
               AND (r.state_id IS NULL OR EXISTS (SELECT 1 FROM states s WHERE s.id = r.state_id))
               AND (r.transition_id IS NULL OR EXISTS (SELECT 1 FROM transitions x WHERE x.id = r.transition_id))",
        )
        .bind(&payload)
        .execute(&mut *tx)
        .await?;
        sqlx::query(
            "INSERT INTO test_case_threats
             SELECT r.* FROM jsonb_array_elements($1::jsonb -> 'threats') e,
                  LATERAL jsonb_populate_record(NULL::test_case_threats, e) r
             WHERE EXISTS (SELECT 1 FROM tm_threats h WHERE h.id = r.threat_id)",
        )
        .bind(&payload)
        .execute(&mut *tx)
        .await?;
        sqlx::query(
            "INSERT INTO test_results
             SELECT r.* FROM jsonb_array_elements($1::jsonb -> 'results') e,
                  LATERAL jsonb_populate_record(NULL::test_results, e) r",
        )
        .bind(&payload)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        self.get_test_case(id).await
    }

    /// Whether the feature already has a test case with exactly this name.
    pub async fn test_case_name_exists(&self, feature_id: Uuid, name: &str) -> Result<bool> {
        Ok(sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM test_cases WHERE feature_id = $1 AND name = $2)",
        )
        .bind(feature_id)
        .bind(name)
        .fetch_one(&self.pool)
        .await?)
    }

    /// Moves a test case to another feature, clearing its assignments.
    pub async fn move_test_case(&self, id: Uuid, feature_id: Uuid) -> Result<TestCase> {
        self.get_feature(feature_id).await?;
        let mut tx = self.pool.begin().await?;
        let done = sqlx::query(
            "UPDATE test_cases SET feature_id = $2, generated_from_model_id = NULL,
                 tenant_id = (SELECT p.tenant_id FROM features f JOIN components c ON c.id = f.component_id
                              JOIN projects p ON p.id = c.project_id WHERE f.id = $2),
                 version = version + 1, updated_at = now()
             WHERE id = $1",
        )
        .bind(id)
        .bind(feature_id)
        .execute(&mut *tx)
        .await?;
        if done.rows_affected() == 0 {
            return Err(StorageError::NotFound("test case"));
        }
        write_assignments(&mut tx, id, &[]).await?;
        // Threats of another project's threat model cannot stay linked.
        sqlx::query(
            "DELETE FROM test_case_threats l USING tm_threats t, threat_models m
             WHERE l.test_case_id = $1 AND t.id = l.threat_id AND m.id = t.threat_model_id
               AND m.project_id <> (SELECT c.project_id FROM features f
                                    JOIN components c ON c.id = f.component_id WHERE f.id = $2)",
        )
        .bind(id)
        .bind(feature_id)
        .execute(&mut *tx)
        .await?;
        let tc = load_test_case(&mut tx, id).await?;
        tx.commit().await?;
        Ok(tc)
    }

    /// Assignments of a test case.
    pub async fn list_assignments(&self, test_case_id: Uuid) -> Result<Vec<Assignment>> {
        Ok(self.get_test_case(test_case_id).await?.assignments)
    }

    /// Replaces all assignments of a test case.
    pub async fn replace_assignments(
        &self,
        test_case_id: Uuid,
        assignments: &[NewAssignment],
    ) -> Result<Vec<Assignment>> {
        let mut tx = self.pool.begin().await?;
        let tc = load_test_case(&mut tx, test_case_id).await?;
        validate_assignments(&mut tx, tc.feature_id, tc.data.steps.len(), assignments).await?;
        write_assignments(&mut tx, test_case_id, assignments).await?;
        let tc = load_test_case(&mut tx, test_case_id).await?;
        tx.commit().await?;
        Ok(tc.assignments)
    }

    /// Assigns a test case to a state or transition (idempotent).
    pub async fn assign(&self, test_case_id: Uuid, target: AssignmentTarget) -> Result<()> {
        let mut tx = self.pool.begin().await?;
        let tc = load_test_case(&mut tx, test_case_id).await?;
        let (sql, entity) = match target {
            AssignmentTarget::State(_) => ("SELECT model_id FROM states WHERE id = $1", "state"),
            AssignmentTarget::Transition(_) => (
                "SELECT model_id FROM transitions WHERE id = $1",
                "transition",
            ),
        };
        let (AssignmentTarget::State(id) | AssignmentTarget::Transition(id)) = target;
        let model_id: Uuid = sqlx::query_scalar(sql)
            .bind(id)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or(StorageError::NotFound(entity))?;
        let new = [NewAssignment {
            model_id,
            target,
            step_order: None,
        }];
        validate_assignments(&mut tx, tc.feature_id, tc.data.steps.len(), &new).await?;
        insert_assignments(&mut tx, test_case_id, &new).await?;
        tx.commit().await?;
        Ok(())
    }

    /// Removes all assignments of a test case to a state or transition.
    pub async fn unassign(&self, test_case_id: Uuid, target: AssignmentTarget) -> Result<()> {
        let (state, transition) = target_ids(target);
        sqlx::query(
            "DELETE FROM assignments WHERE test_case_id = $1
               AND state_id IS NOT DISTINCT FROM $2 AND transition_id IS NOT DISTINCT FROM $3",
        )
        .bind(test_case_id)
        .bind(state)
        .bind(transition)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// Test cases assigned to a state or transition.
    pub async fn test_cases_for_target(&self, target: AssignmentTarget) -> Result<Vec<TestCase>> {
        let (state, transition) = target_ids(target);
        match target {
            AssignmentTarget::State(id) => self.get_state(id).await.map(|_| ())?,
            AssignmentTarget::Transition(id) => self.get_transition(id).await.map(|_| ())?,
        }
        self.test_cases_where(
            "SELECT DISTINCT t.* FROM test_cases t JOIN assignments a ON a.test_case_id = t.id
             WHERE ($1::uuid IS NOT NULL AND a.state_id = $1)
                OR ($2::uuid IS NOT NULL AND a.transition_id = $2)
             ORDER BY t.created_at, t.id",
            state,
            transition,
        )
        .await
    }

    /// Test cases assigned anywhere in a model.
    pub async fn test_cases_for_model(&self, model_id: Uuid) -> Result<Vec<TestCase>> {
        self.get_model_graph(model_id).await?;
        self.test_cases_where(
            "SELECT DISTINCT t.* FROM test_cases t JOIN assignments a ON a.test_case_id = t.id
             WHERE a.model_id = $1 AND $2::uuid IS NULL
             ORDER BY t.created_at, t.id",
            Some(model_id),
            None,
        )
        .await
    }

    /// Test cases generated from a model (origin `generated`), with their assignments.
    pub async fn generated_test_cases(&self, model_id: Uuid) -> Result<Vec<TestCase>> {
        self.test_cases_where(
            "SELECT t.* FROM test_cases t
             WHERE t.generated_from_model_id = $1 AND t.origin = 'generated' AND $2::uuid IS NULL
             ORDER BY t.created_at, t.id",
            Some(model_id),
            None,
        )
        .await
    }

    async fn test_cases_where(
        &self,
        sql: &str,
        a: Option<Uuid>,
        b: Option<Uuid>,
    ) -> Result<Vec<TestCase>> {
        let mut conn = self.pool.acquire().await?;
        let rows = sqlx::query(sql)
            .bind(a)
            .bind(b)
            .fetch_all(&mut *conn)
            .await?;
        let mut items = rows.iter().map(test_case).collect::<Result<Vec<_>, _>>()?;
        attach_assignments(&mut conn, &mut items).await?;
        Ok(items)
    }

    /// States and transitions of the given models that have at least one assignment.
    pub async fn covered_elements(
        &self,
        model_ids: &[Uuid],
    ) -> Result<(HashSet<Uuid>, HashSet<Uuid>)> {
        let rows = sqlx::query(
            "SELECT DISTINCT state_id, transition_id FROM assignments WHERE model_id = ANY($1)",
        )
        .bind(model_ids)
        .fetch_all(&self.pool)
        .await?;
        let mut states = HashSet::new();
        let mut transitions = HashSet::new();
        for row in rows {
            if let Some(s) = row.try_get::<Option<Uuid>, _>("state_id")? {
                states.insert(s);
            }
            if let Some(t) = row.try_get::<Option<Uuid>, _>("transition_id")? {
                transitions.insert(t);
            }
        }
        Ok((states, transitions))
    }

    /// Persists generated test cases with origin `generated` and their assignments.
    pub async fn save_generated(
        &self,
        model_id: Uuid,
        cases: &[(TestCaseData, Vec<NewAssignment>)],
    ) -> Result<Vec<TestCase>> {
        let mut tx = self.pool.begin().await?;
        let feature_id: Uuid = sqlx::query_scalar("SELECT feature_id FROM models WHERE id = $1")
            .bind(model_id)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or(StorageError::NotFound("model"))?;
        let mut ids = Vec::with_capacity(cases.len());
        for (data, assignments) in cases {
            ids.push(
                insert_test_case(
                    &mut tx,
                    feature_id,
                    data,
                    Origin::Generated,
                    Some(model_id),
                    assignments,
                )
                .await?,
            );
        }
        let mut out = Vec::with_capacity(ids.len());
        for id in ids {
            out.push(load_test_case(&mut tx, id).await?);
        }
        tx.commit().await?;
        Ok(out)
    }
}
