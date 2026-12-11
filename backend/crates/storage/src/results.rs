//! Imported test results (FR-050..FR-053). Matching happens in the API; this records and reads.

use std::collections::{HashMap, HashSet};

use chrono::{DateTime, Utc};
use sqlx::postgres::PgRow;
use sqlx::{PgConnection, Row};
use tm_domain::TestResult;
use uuid::Uuid;

use crate::{parse_col, Result, StorageError, Store};

/// A result to record; the run is given separately.
#[derive(Debug, Clone, PartialEq)]
pub struct NewResult {
    /// Matched test case.
    pub test_case_id: Uuid,
    /// Outcome.
    pub status: tm_domain::ResultStatus,
    /// Duration in milliseconds.
    pub duration_ms: Option<i64>,
    /// Failure or error message.
    pub message: Option<String>,
    /// When it ran.
    pub executed_at: DateTime<Utc>,
}

/// One run of a project: how its stored results came out.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RunTrend {
    /// The run id the results were imported under.
    pub run_id: String,
    /// When the run ran (the latest result time in it).
    pub executed_at: DateTime<Utc>,
    /// Results in the run, by outcome.
    pub passed: i64,
    pub failed: i64,
    pub skipped: i64,
    pub error: i64,
}

/// A test case whose outcome flips between runs.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FlakyTest {
    pub test_case_id: Uuid,
    pub name: String,
    /// Results of the test case in the window (skipped ones are left out).
    pub runs: i64,
    /// Changes between passing and not passing from one run to the next.
    pub flips: i64,
    /// Failed or errored results in the window.
    pub failures: i64,
    /// Outcome in the newest run.
    pub last_passed: bool,
}

/// A model's test cases in one run.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ModelRunPoint {
    pub run_id: String,
    /// Assigned test cases that have a result in the run.
    pub executed: i64,
    /// Of those, the ones that passed.
    pub passed: i64,
}

/// Results of a model's test cases over the runs of the window.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ModelTrend {
    pub model_id: Uuid,
    pub name: String,
    /// Test cases assigned to the model now.
    pub assigned: i64,
    pub points: Vec<ModelRunPoint>,
}

/// Trends of a project, computed from the stored results (nothing is stored for it).
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct ResultTrends {
    /// Oldest first.
    pub runs: Vec<RunTrend>,
    pub flaky: Vec<FlakyTest>,
    pub models: Vec<ModelTrend>,
}

/// A test case counts as flaky from this many flips; one flip is a regression or a fix.
pub const FLAKY_MIN_FLIPS: i64 = 2;

/// Flaky tests from `(test case, name, passed, ...)` results given oldest first per test case. Skipped results are
/// left out by the caller. Most flips first, then most failures, then name.
pub(crate) fn flaky_from(rows: &[(Uuid, String, bool)]) -> Vec<FlakyTest> {
    let mut order: Vec<Uuid> = Vec::new();
    let mut by: HashMap<Uuid, (String, Vec<bool>)> = HashMap::new();
    for (id, name, passed) in rows {
        by.entry(*id)
            .or_insert_with(|| {
                order.push(*id);
                (name.clone(), Vec::new())
            })
            .1
            .push(*passed);
    }
    let mut out: Vec<FlakyTest> = order
        .into_iter()
        .filter_map(|id| {
            let (name, seq) = by.remove(&id)?;
            let flips = seq.windows(2).filter(|w| w[0] != w[1]).count() as i64;
            (flips >= FLAKY_MIN_FLIPS).then(|| FlakyTest {
                test_case_id: id,
                name,
                runs: seq.len() as i64,
                flips,
                failures: seq.iter().filter(|p| !**p).count() as i64,
                last_passed: *seq.last().unwrap_or(&true),
            })
        })
        .collect();
    out.sort_by(|a, b| {
        b.flips
            .cmp(&a.flips)
            .then(b.failures.cmp(&a.failures))
            .then(a.name.cmp(&b.name))
    });
    out
}

pub(crate) fn test_result(row: &PgRow) -> Result<TestResult, sqlx::Error> {
    Ok(TestResult {
        id: row.try_get("id")?,
        test_case_id: row.try_get("test_case_id")?,
        run_id: row.try_get("run_id")?,
        status: parse_col(row, "status")?,
        duration_ms: row.try_get("duration_ms")?,
        message: row.try_get("message")?,
        executed_at: row.try_get("executed_at")?,
        source: row.try_get("source")?,
    })
}

/// Latest result of each of `ids`: newest run first, ties by import time.
pub(crate) async fn latest_results(
    conn: &mut PgConnection,
    ids: &[Uuid],
) -> Result<HashMap<Uuid, TestResult>> {
    let rows = sqlx::query(
        "SELECT DISTINCT ON (test_case_id) * FROM test_results WHERE test_case_id = ANY($1)
         ORDER BY test_case_id, executed_at DESC, imported_at DESC",
    )
    .bind(ids)
    .fetch_all(&mut *conn)
    .await?;
    rows.iter()
        .map(|r| test_result(r).map(|t| (t.test_case_id, t)))
        .collect::<Result<_, sqlx::Error>>()
        .map_err(Into::into)
}

impl Store {
    /// `(id, name)` of every test case of a project, for matching.
    pub async fn project_test_case_names(&self, project_id: Uuid) -> Result<Vec<(Uuid, String)>> {
        self.get_project(project_id).await?;
        let rows = sqlx::query(
            "SELECT t.id, t.name FROM test_cases t
             JOIN features f ON f.id = t.feature_id
             JOIN components c ON c.id = f.component_id
             WHERE c.project_id = $1",
        )
        .bind(project_id)
        .fetch_all(&self.pool)
        .await?;
        rows.iter()
            .map(|r| Ok((r.try_get("id")?, r.try_get("name")?)))
            .collect::<Result<_, sqlx::Error>>()
            .map_err(Into::into)
    }

    /// Which of `test_case_ids` already have a result for `run_id`.
    pub async fn recorded_in_run(
        &self,
        test_case_ids: &[Uuid],
        run_id: &str,
    ) -> Result<HashSet<Uuid>> {
        let ids: Vec<Uuid> = sqlx::query_scalar(
            "SELECT test_case_id FROM test_results WHERE run_id = $2 AND test_case_id = ANY($1)",
        )
        .bind(test_case_ids)
        .bind(run_id)
        .fetch_all(&self.pool)
        .await?;
        Ok(ids.into_iter().collect())
    }

    /// Records results of one run for test cases of `project_id`; a test case that already has
    /// a result for the run is left alone. Returns how many were recorded.
    pub async fn record_results(
        &self,
        project_id: Uuid,
        run_id: &str,
        source: &str,
        results: &[NewResult],
    ) -> Result<u64> {
        if results.is_empty() {
            return Ok(0);
        }
        let mut tx = self.pool.begin().await?;
        let tenant: String = sqlx::query_scalar("SELECT tenant_id FROM projects WHERE id = $1")
            .bind(project_id)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or(StorageError::NotFound("project"))?;
        let ids: Vec<Uuid> = results.iter().map(|_| Uuid::new_v4()).collect();
        let cases: Vec<Uuid> = results.iter().map(|r| r.test_case_id).collect();
        let statuses: Vec<&str> = results.iter().map(|r| r.status.as_str()).collect();
        let durations: Vec<Option<i64>> = results.iter().map(|r| r.duration_ms).collect();
        let messages: Vec<Option<String>> = results.iter().map(|r| r.message.clone()).collect();
        let times: Vec<DateTime<Utc>> = results.iter().map(|r| r.executed_at).collect();
        // Only test cases of this project are written, whatever the caller passed.
        let done = sqlx::query(
            "INSERT INTO test_results
                 (id, tenant_id, test_case_id, run_id, status, duration_ms, message, executed_at, source)
             SELECT u.id, $1, u.tc, $2, u.st, u.d, u.m, u.at, $3
             FROM UNNEST($4::uuid[], $5::uuid[], $6::text[], $7::int8[], $8::text[], $9::timestamptz[])
                  AS u(id, tc, st, d, m, at)
             JOIN test_cases t ON t.id = u.tc
             JOIN features f ON f.id = t.feature_id
             JOIN components c ON c.id = f.component_id
             WHERE c.project_id = $10
             ON CONFLICT (test_case_id, run_id) DO NOTHING",
        )
        .bind(&tenant)
        .bind(run_id)
        .bind(source)
        .bind(&ids)
        .bind(&cases)
        .bind(&statuses)
        .bind(&durations)
        .bind(&messages)
        .bind(&times)
        .bind(project_id)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(done.rows_affected())
    }

    /// Pass rate per run, flaky tests and results per model over the newest `runs` runs of a project (ADR 0073).
    pub async fn result_trends(&self, project_id: Uuid, runs: i64) -> Result<ResultTrends> {
        self.get_project(project_id).await?;
        let rows = sqlx::query(
            "SELECT r.run_id, max(r.executed_at) AS executed_at,
                    count(*) FILTER (WHERE r.status = 'passed') AS passed,
                    count(*) FILTER (WHERE r.status = 'failed') AS failed,
                    count(*) FILTER (WHERE r.status = 'skipped') AS skipped,
                    count(*) FILTER (WHERE r.status = 'error') AS error
             FROM test_results r
             JOIN test_cases t ON t.id = r.test_case_id
             JOIN features f ON f.id = t.feature_id
             JOIN components c ON c.id = f.component_id
             WHERE c.project_id = $1
             GROUP BY r.run_id
             ORDER BY max(r.executed_at) DESC, r.run_id DESC
             LIMIT $2",
        )
        .bind(project_id)
        .bind(runs)
        .fetch_all(&self.pool)
        .await?;
        let mut run_list = rows
            .iter()
            .map(|r| {
                Ok(RunTrend {
                    run_id: r.try_get("run_id")?,
                    executed_at: r.try_get("executed_at")?,
                    passed: r.try_get("passed")?,
                    failed: r.try_get("failed")?,
                    skipped: r.try_get("skipped")?,
                    error: r.try_get("error")?,
                })
            })
            .collect::<Result<Vec<_>, sqlx::Error>>()?;
        run_list.reverse();
        let ids: Vec<String> = run_list.iter().map(|r| r.run_id.clone()).collect();
        if ids.is_empty() {
            return Ok(ResultTrends::default());
        }

        let rows = sqlx::query(
            "SELECT t.id, t.name, (r.status = 'passed') AS passed
             FROM test_results r
             JOIN test_cases t ON t.id = r.test_case_id
             JOIN features f ON f.id = t.feature_id
             JOIN components c ON c.id = f.component_id
             WHERE c.project_id = $1 AND r.run_id = ANY($2) AND r.status <> 'skipped'
             ORDER BY t.id, r.executed_at, r.imported_at",
        )
        .bind(project_id)
        .bind(&ids)
        .fetch_all(&self.pool)
        .await?;
        let seq = rows
            .iter()
            .map(|r| Ok((r.try_get("id")?, r.try_get("name")?, r.try_get("passed")?)))
            .collect::<Result<Vec<(Uuid, String, bool)>, sqlx::Error>>()?;
        let flaky = flaky_from(&seq);

        let rows = sqlx::query(
            "SELECT m.id, m.name,
                    (SELECT count(DISTINCT a2.test_case_id) FROM assignments a2 WHERE a2.model_id = m.id) AS assigned,
                    r.run_id,
                    count(DISTINCT a.test_case_id) AS executed,
                    count(DISTINCT a.test_case_id) FILTER (WHERE r.status = 'passed') AS passed
             FROM models m
             JOIN features f ON f.id = m.feature_id
             JOIN components c ON c.id = f.component_id
             JOIN assignments a ON a.model_id = m.id
             JOIN test_results r ON r.test_case_id = a.test_case_id AND r.run_id = ANY($2)
             WHERE c.project_id = $1
             GROUP BY m.id, m.name, r.run_id
             ORDER BY m.name, m.id",
        )
        .bind(project_id)
        .bind(&ids)
        .fetch_all(&self.pool)
        .await?;
        let mut models: Vec<ModelTrend> = Vec::new();
        for r in &rows {
            let id: Uuid = r.try_get("id")?;
            let point = ModelRunPoint {
                run_id: r.try_get("run_id")?,
                executed: r.try_get("executed")?,
                passed: r.try_get("passed")?,
            };
            match models.last_mut().filter(|m| m.model_id == id) {
                Some(m) => m.points.push(point),
                None => models.push(ModelTrend {
                    model_id: id,
                    name: r.try_get("name")?,
                    assigned: r.try_get("assigned")?,
                    points: vec![point],
                }),
            }
        }
        // Points follow the run order of the window.
        for m in &mut models {
            m.points
                .sort_by_key(|p| ids.iter().position(|i| *i == p.run_id));
        }
        Ok(ResultTrends {
            runs: run_list,
            flaky,
            models,
        })
    }

    /// Result history of a test case, newest first.
    pub async fn test_results(&self, test_case_id: Uuid, limit: i64) -> Result<Vec<TestResult>> {
        self.get_test_case(test_case_id).await?;
        let rows = sqlx::query(
            "SELECT * FROM test_results WHERE test_case_id = $1
             ORDER BY executed_at DESC, imported_at DESC LIMIT $2",
        )
        .bind(test_case_id)
        .bind(limit)
        .fetch_all(&self.pool)
        .await?;
        rows.iter()
            .map(test_result)
            .collect::<Result<_, sqlx::Error>>()
            .map_err(Into::into)
    }

    /// States and transitions of the given models that are covered and whose covering test
    /// cases all have a latest result of `passed`.
    pub async fn passing_elements(
        &self,
        model_ids: &[Uuid],
    ) -> Result<(HashSet<Uuid>, HashSet<Uuid>)> {
        let rows = sqlx::query(
            "WITH latest AS (
                 SELECT DISTINCT ON (r.test_case_id) r.test_case_id, r.status
                 FROM test_results r
                 WHERE r.test_case_id IN (SELECT test_case_id FROM assignments WHERE model_id = ANY($1))
                 ORDER BY r.test_case_id, r.executed_at DESC, r.imported_at DESC)
             SELECT a.state_id, a.transition_id
             FROM assignments a LEFT JOIN latest l ON l.test_case_id = a.test_case_id
             WHERE a.model_id = ANY($1)
             GROUP BY a.state_id, a.transition_id
             HAVING bool_and(l.status IS NOT DISTINCT FROM 'passed')",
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
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rows(seq: &[(u128, &str, bool)]) -> Vec<(Uuid, String, bool)> {
        seq.iter()
            .map(|(i, n, p)| (Uuid::from_u128(*i), (*n).to_owned(), *p))
            .collect()
    }

    #[test]
    fn flaky_needs_two_flips_not_one_regression() {
        let r = rows(&[
            (1, "regressed", true),
            (1, "regressed", true),
            (1, "regressed", false),
            (2, "flaky", true),
            (2, "flaky", false),
            (2, "flaky", true),
            (3, "stable", true),
            (3, "stable", true),
        ]);
        let f = flaky_from(&r);
        assert_eq!(f.len(), 1);
        assert_eq!(
            (
                f[0].name.as_str(),
                f[0].flips,
                f[0].runs,
                f[0].failures,
                f[0].last_passed
            ),
            ("flaky", 2, 3, 1, true)
        );
    }

    #[test]
    fn flaky_is_ordered_by_flips_then_failures_then_name() {
        let r = rows(&[
            (1, "b", true),
            (1, "b", false),
            (1, "b", true),
            (2, "a", true),
            (2, "a", false),
            (2, "a", true),
            (3, "c", true),
            (3, "c", false),
            (3, "c", true),
            (3, "c", false),
        ]);
        let names: Vec<_> = flaky_from(&r).into_iter().map(|f| f.name).collect();
        assert_eq!(names, ["c", "a", "b"]);
    }
}
