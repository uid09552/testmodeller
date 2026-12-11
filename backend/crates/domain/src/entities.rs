//! Persisted entities and their enumerations.

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::graph::ModelGraph;

/// Error returned when parsing an enumeration from its string form fails.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
#[error("invalid value '{value}' for {kind}")]
pub struct ParseEnumError {
    /// Name of the enumeration.
    pub kind: &'static str,
    /// Rejected input.
    pub value: String,
}

macro_rules! string_enum {
    ($(#[$meta:meta])* $name:ident { $($variant:ident => $text:literal),+ $(,)? }) => {
        $(#[$meta])*
        #[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, ::serde::Serialize, ::serde::Deserialize)]
        pub enum $name {
            $(
                #[serde(rename = $text)]
                $variant,
            )+
        }

        impl $name {
            /// Wire and storage representation.
            pub fn as_str(self) -> &'static str {
                match self {
                    $(Self::$variant => $text,)+
                }
            }
        }

        impl ::std::str::FromStr for $name {
            type Err = $crate::entities::ParseEnumError;

            fn from_str(s: &str) -> Result<Self, Self::Err> {
                match s {
                    $($text => Ok(Self::$variant),)+
                    _ => Err($crate::entities::ParseEnumError { kind: stringify!($name), value: s.to_owned() }),
                }
            }
        }

        impl ::std::fmt::Display for $name {
            fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
                f.write_str(self.as_str())
            }
        }
    };
}
pub(crate) use string_enum;

string_enum!(
    /// How a test case came into existence.
    Origin { Manual => "manual", Generated => "generated", Ai => "ai" }
);
string_enum!(
    /// Outcome of an imported test result.
    ResultStatus { Passed => "passed", Failed => "failed", Skipped => "skipped", Error => "error" }
);
string_enum!(
    /// Lifecycle status of a test case.
    TestCaseStatus { Draft => "draft", Approved => "approved", Deprecated => "deprecated" }
);
string_enum!(
    /// Test case priority.
    Priority { Low => "low", Medium => "medium", High => "high" }
);
string_enum!(
    /// Lifecycle status of a model.
    ModelStatus { Draft => "draft", Ready => "ready" }
);
string_enum!(
    /// Review status of an AI proposal.
    ProposalStatus { Pending => "pending", Accepted => "accepted", Rejected => "rejected" }
);
string_enum!(
    /// What an AI proposal suggests.
    ProposalKind {
        Model => "model",
        StatesAndTransitions => "states-and-transitions",
        TestCases => "test-cases",
        FeatureDescription => "feature-description",
        TestData => "test-data",
    }
);
string_enum!(
    /// Status of an asynchronous job.
    JobStatus { Queued => "queued", Running => "running", Succeeded => "succeeded", Failed => "failed" }
);
string_enum!(
    /// Configured LLM provider.
    AiProvider {
        OpenAiCompatible => "openai-compatible",
        Anthropic => "anthropic",
        Local => "local",
        None => "none",
    }
);
string_enum!(
    /// Coverage criterion for test generation.
    CoverageCriterion {
        State => "state",
        Transition => "transition",
        TransitionPair => "transition-pair",
        BoundedPaths => "bounded-paths",
        PrimePaths => "prime-paths",
        ReachElement => "reach-element",
        Random => "random",
        Requirement => "requirement",
        SneakPath => "sneak-path",
    }
);

/// Fields shared by all versioned entities.
#[derive(Debug, Clone, PartialEq)]
pub struct Audit {
    /// Entity id.
    pub id: Uuid,
    /// Optimistic concurrency version, starts at 1.
    pub version: i32,
    /// Creation time.
    pub created_at: DateTime<Utc>,
    /// Last update time.
    pub updated_at: DateTime<Utc>,
}

/// Top-level container.
#[derive(Debug, Clone, PartialEq)]
pub struct Project {
    /// Audit fields.
    pub audit: Audit,
    /// Name.
    pub name: String,
    /// Optional description.
    pub description: Option<String>,
    /// Tags (labels), see [`crate::tags`].
    pub tags: Vec<String>,
}

/// Part of the system under test.
#[derive(Debug, Clone, PartialEq)]
pub struct Component {
    /// Audit fields.
    pub audit: Audit,
    /// Owning project.
    pub project_id: Uuid,
    /// Name.
    pub name: String,
    /// Optional description.
    pub description: Option<String>,
    /// Tags (labels), see [`crate::tags`].
    pub tags: Vec<String>,
}

/// Capability within a component.
#[derive(Debug, Clone, PartialEq)]
pub struct Feature {
    /// Audit fields.
    pub audit: Audit,
    /// Owning component.
    pub component_id: Uuid,
    /// Name.
    pub name: String,
    /// Optional description.
    pub description: Option<String>,
    /// Free-text (markdown) scenario description.
    pub scenario_description: Option<String>,
    /// Tags.
    pub tags: Vec<String>,
}

/// Model metadata plus aggregate counts.
#[derive(Debug, Clone, PartialEq)]
pub struct ModelSummary {
    /// Audit fields.
    pub audit: Audit,
    /// Owning feature.
    pub feature_id: Uuid,
    /// Name.
    pub name: String,
    /// Optional description.
    pub description: Option<String>,
    /// Draft or ready.
    pub status: ModelStatus,
    /// Tags (labels), see [`crate::tags`].
    pub tags: Vec<String>,
    /// Number of states.
    pub state_count: i64,
    /// Number of transitions.
    pub transition_count: i64,
    /// Number of distinct test cases assigned anywhere in the model.
    pub test_case_count: i64,
}

/// A model including its graph and per-element assignment counts.
#[derive(Debug, Clone, PartialEq)]
pub struct Model {
    /// Metadata and counts.
    pub summary: ModelSummary,
    /// States, transitions and variables.
    pub graph: ModelGraph,
    /// Distinct assigned test cases per state id.
    pub state_test_case_counts: std::collections::HashMap<Uuid, i64>,
    /// Distinct assigned test cases per transition id.
    pub transition_test_case_counts: std::collections::HashMap<Uuid, i64>,
    /// The editor's layout, opaque here (ADR 0010).
    pub layout: Option<serde_json::Value>,
}

/// Entry of a model's version history.
#[derive(Debug, Clone, PartialEq)]
pub struct ModelVersion {
    /// Version number.
    pub version: i32,
    /// Time the version was created.
    pub created_at: DateTime<Utc>,
    /// Short description of the change.
    pub summary: Option<String>,
}

/// Snapshot of a model stored for each version.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelSnapshot {
    /// Name at that version.
    pub name: String,
    /// Description at that version.
    pub description: Option<String>,
    /// Status at that version.
    pub status: ModelStatus,
    /// Graph at that version.
    pub graph: ModelGraph,
    /// Editor layout at that version; absent in snapshots taken before layout existed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub layout: Option<serde_json::Value>,
}

/// One step of a test case.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TestStep {
    /// 1-based position.
    pub order: i32,
    /// Action to perform.
    pub action: String,
    /// Expected result.
    pub expected: String,
    /// Values of the model's variables when the step starts (generated test cases only).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub data: Option<std::collections::BTreeMap<String, serde_json::Value>>,
}

/// Target of an assignment.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum AssignmentTarget {
    /// A state.
    State(Uuid),
    /// A transition (model step).
    Transition(Uuid),
}

/// Links a test case to a state or transition of a model.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct Assignment {
    /// Assigned test case.
    pub test_case_id: Uuid,
    /// Model containing the target.
    pub model_id: Uuid,
    /// State or transition.
    pub target: AssignmentTarget,
    /// Optional test step the assignment refers to.
    pub step_order: Option<i32>,
}

/// Editable fields of a test case.
#[derive(Debug, Clone, PartialEq)]
pub struct TestCaseData {
    /// Name.
    pub name: String,
    /// Optional description.
    pub description: Option<String>,
    /// Optional preconditions.
    pub preconditions: Option<String>,
    /// Optional priority.
    pub priority: Option<Priority>,
    /// Status (defaults to draft).
    pub status: TestCaseStatus,
    /// Tags.
    pub tags: Vec<String>,
    /// Ordered steps.
    pub steps: Vec<TestStep>,
    /// Optional http(s) link to the implementation.
    pub implementation_url: Option<String>,
    /// Optional http(s) link to the backlog item (the requirement).
    pub backlog_url: Option<String>,
    /// Optional table of values; steps refer to a column as `<column>` (ADR 0076).
    pub data_table: Option<DataTable>,
}

/// Most rows of a test case's data table.
pub const MAX_DATA_ROWS: usize = 50;
/// Most columns of a test case's data table.
pub const MAX_DATA_COLUMNS: usize = 10;
/// Longest column name and cell, in characters.
pub const MAX_DATA_CELL: usize = 200;

/// A table of values for a test case: one concrete test per row (ADR 0076).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DataTable {
    /// Column names: letters, digits, `_` and `-`, unique ignoring case.
    pub columns: Vec<String>,
    /// Rows of cells, as many as columns.
    pub rows: Vec<Vec<String>>,
}

impl DataTable {
    /// Checks the limits and the shape; the message says what to change.
    pub fn validate(&self) -> Result<(), String> {
        if self.columns.is_empty() || self.columns.len() > MAX_DATA_COLUMNS {
            return Err(format!("columns: between 1 and {MAX_DATA_COLUMNS} columns"));
        }
        if self.rows.is_empty() || self.rows.len() > MAX_DATA_ROWS {
            return Err(format!("rows: between 1 and {MAX_DATA_ROWS} rows"));
        }
        let mut seen: Vec<String> = Vec::new();
        for c in &self.columns {
            let ok = !c.is_empty()
                && c.chars().count() <= MAX_DATA_CELL
                && c.chars()
                    .all(|ch| ch.is_ascii_alphanumeric() || ch == '_' || ch == '-');
            if !ok {
                return Err(format!(
                    "columns: \"{c}\" must be letters, digits, _ or - (at most {MAX_DATA_CELL})"
                ));
            }
            let lower = c.to_lowercase();
            if seen.contains(&lower) {
                return Err(format!("columns: \"{c}\" is used twice"));
            }
            seen.push(lower);
        }
        for (i, r) in self.rows.iter().enumerate() {
            if r.len() != self.columns.len() {
                return Err(format!(
                    "rows: row {} has {} cells, the table has {} columns",
                    i + 1,
                    r.len(),
                    self.columns.len()
                ));
            }
            if r.iter().any(|c| c.chars().count() > MAX_DATA_CELL) {
                return Err(format!(
                    "rows: a cell of row {} is longer than {MAX_DATA_CELL}",
                    i + 1
                ));
            }
        }
        Ok(())
    }

    /// `text` with every `<column>` replaced by the cell of `row` (matching ignores case; other text stays).
    pub fn fill(&self, text: &str, row: &[String]) -> String {
        let mut out = String::with_capacity(text.len());
        let mut rest = text;
        while let Some(start) = rest.find('<') {
            out.push_str(&rest[..start]);
            let after = &rest[start + 1..];
            match after.find('>') {
                Some(end) => {
                    let name = &after[..end];
                    match self
                        .columns
                        .iter()
                        .position(|c| c.eq_ignore_ascii_case(name))
                    {
                        Some(i) => out.push_str(&row[i]),
                        None => out.push_str(&rest[start..start + end + 2]),
                    }
                    rest = &after[end + 1..];
                }
                None => {
                    out.push_str(&rest[start..]);
                    rest = "";
                }
            }
        }
        out.push_str(rest);
        out
    }
}

impl TestCaseData {
    /// One concrete test case per row of the data table, in row order; the same input always gives the same cases.
    /// The name gets ` [column=value, …]`, the steps are filled and the copies have no data table. Without a table
    /// (or an invalid one) the result is empty.
    pub fn expand(&self) -> Vec<TestCaseData> {
        let Some(table) = self.data_table.as_ref().filter(|t| t.validate().is_ok()) else {
            return Vec::new();
        };
        table
            .rows
            .iter()
            .map(|row| {
                let label: Vec<String> = table
                    .columns
                    .iter()
                    .zip(row)
                    .map(|(c, v)| format!("{c}={v}"))
                    .collect();
                let mut data = self.clone();
                data.name = format!("{} [{}]", self.name, label.join(", "));
                data.steps = self
                    .steps
                    .iter()
                    .map(|st| TestStep {
                        order: st.order,
                        action: table.fill(&st.action, row),
                        expected: table.fill(&st.expected, row),
                        data: st.data.clone(),
                    })
                    .collect();
                data.data_table = None;
                data
            })
            .collect()
    }
}

#[cfg(test)]
mod data_table_tests {
    use super::*;

    fn table() -> DataTable {
        DataTable {
            columns: vec!["user".into(), "pw".into()],
            rows: vec![
                vec!["ann".into(), "x1".into()],
                vec!["bob".into(), "<pw>".into()],
            ],
        }
    }

    fn case() -> TestCaseData {
        TestCaseData {
            name: "Login".into(),
            description: None,
            preconditions: None,
            priority: None,
            status: TestCaseStatus::Draft,
            tags: vec![],
            steps: vec![TestStep {
                order: 1,
                action: "Sign in as <USER> with <pw>; keep <other> and a < b".into(),
                expected: "Hello <user>".into(),
                data: None,
            }],
            implementation_url: None,
            backlog_url: None,
            data_table: Some(table()),
        }
    }

    #[test]
    fn fill_replaces_known_columns_in_any_case_and_leaves_the_rest() {
        let t = table();
        let row = &t.rows[0];
        assert_eq!(
            t.fill("Sign in as <USER> with <pw>; keep <other> and a < b", row),
            "Sign in as ann with x1; keep <other> and a < b"
        );
        assert_eq!(t.fill("no placeholder <", row), "no placeholder <");
    }

    #[test]
    fn a_cell_that_looks_like_a_placeholder_is_not_replaced_again() {
        let t = table();
        assert_eq!(t.fill("<pw>", &t.rows[1]), "<pw>");
    }

    #[test]
    fn expand_gives_one_case_per_row_in_order_and_is_deterministic() {
        let a = case().expand();
        assert_eq!(a, case().expand());
        assert_eq!(a.len(), 2);
        assert_eq!(a[0].name, "Login [user=ann, pw=x1]");
        assert_eq!(
            a[0].steps[0].action,
            "Sign in as ann with x1; keep <other> and a < b"
        );
        assert_eq!(a[1].steps[0].expected, "Hello bob");
        assert!(a.iter().all(|c| c.data_table.is_none()));
    }

    #[test]
    fn validate_checks_limits_names_and_shape() {
        assert!(table().validate().is_ok());
        let mut t = table();
        t.columns[1] = "USER".into();
        assert!(t.validate().unwrap_err().contains("used twice"));
        let mut t = table();
        t.columns[0] = "has space".into();
        assert!(t.validate().is_err());
        let mut t = table();
        t.rows[0].pop();
        assert!(t.validate().unwrap_err().contains("row 1"));
        let mut t = table();
        t.rows = vec![vec!["a".into(), "b".into()]; MAX_DATA_ROWS + 1];
        assert!(t.validate().is_err());
        let mut t = table();
        t.rows.clear();
        assert!(t.validate().is_err());
        let mut bad = case();
        bad.data_table.as_mut().unwrap().rows.clear();
        assert!(bad.expand().is_empty());
    }
}

/// A test case belonging to a feature.
#[derive(Debug, Clone, PartialEq)]
pub struct TestCase {
    /// Audit fields.
    pub audit: Audit,
    /// Owning feature.
    pub feature_id: Uuid,
    /// Editable fields.
    pub data: TestCaseData,
    /// Origin.
    pub origin: Origin,
    /// Model it was generated from, if any.
    pub generated_from_model_id: Option<Uuid>,
    /// Where the test case is assigned.
    pub assignments: Vec<Assignment>,
    /// Most recent imported result, by execution time.
    pub last_result: Option<TestResult>,
    /// Threats of the project's threat model this test case covers (ADR 0016).
    pub threat_ids: Vec<Uuid>,
}

/// An imported execution result of a test case (FR-052).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TestResult {
    /// Id.
    pub id: Uuid,
    /// Test case it belongs to.
    pub test_case_id: Uuid,
    /// Run it came from; unique per test case.
    pub run_id: String,
    /// Outcome.
    pub status: ResultStatus,
    /// Duration in milliseconds, if reported.
    pub duration_ms: Option<i64>,
    /// Failure or error message, if any.
    pub message: Option<String>,
    /// When the test ran.
    pub executed_at: DateTime<Utc>,
    /// Format and file name it was imported from.
    pub source: String,
}

/// AI-suggested artifact awaiting review.
#[derive(Debug, Clone, PartialEq)]
pub struct Proposal {
    /// Id.
    pub id: Uuid,
    /// Owning project.
    pub project_id: Uuid,
    /// Feature context.
    pub feature_id: Option<Uuid>,
    /// Model context.
    pub model_id: Option<Uuid>,
    /// Kind of artifact.
    pub kind: ProposalKind,
    /// Review status.
    pub status: ProposalStatus,
    /// Payload shaped like the target entity input.
    pub payload: serde_json::Value,
    /// Explanation by the LLM.
    pub rationale: Option<String>,
    /// LLM model id.
    pub source: Option<String>,
    /// Entity created on acceptance.
    pub resulting_entity_id: Option<Uuid>,
    /// Creation time.
    pub created_at: DateTime<Utc>,
}

/// Asynchronous job.
#[derive(Debug, Clone, PartialEq)]
pub struct Job {
    /// Id.
    pub id: Uuid,
    /// Status.
    pub status: JobStatus,
    /// Proposals created by the job.
    pub proposal_ids: Vec<Uuid>,
    /// Error message if failed.
    pub error: Option<String>,
}

/// Non-secret AI provider settings.
#[derive(Debug, Clone, PartialEq)]
pub struct AiSettings {
    /// Provider.
    pub provider: AiProvider,
    /// Base URL of the provider API.
    pub base_url: Option<String>,
    /// LLM model id.
    pub model: Option<String>,
    /// Token budget per request.
    pub max_tokens_per_request: Option<i32>,
}

impl Default for AiSettings {
    fn default() -> Self {
        Self {
            provider: AiProvider::None,
            base_url: None,
            model: None,
            max_tokens_per_request: None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn enums_round_trip_through_strings() {
        for kind in [
            ProposalKind::Model,
            ProposalKind::StatesAndTransitions,
            ProposalKind::TestCases,
            ProposalKind::FeatureDescription,
            ProposalKind::TestData,
        ] {
            assert_eq!(kind.as_str().parse::<ProposalKind>(), Ok(kind));
        }
        assert!("bogus".parse::<Origin>().is_err());
        assert_eq!(
            serde_json::to_string(&CoverageCriterion::TransitionPair).unwrap(),
            "\"transition-pair\""
        );
    }
}
