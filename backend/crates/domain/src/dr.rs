//! Disaster recovery domain (ADR 0032, docs/specification/10-disaster-recovery.md).
//!
//! Pure: shapes, validation, integrity rules, the recovery run state machine and the readiness
//! score. Every item kind is a struct that rejects unknown fields; `normalize` returns the
//! struct re-serialised, so what is stored is never the raw request body.

use chrono::{DateTime, Duration, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use thiserror::Error;
use uuid::Uuid;

/// Longest objective in minutes (ten years).
pub const MAX_MINUTES: u32 = 5_256_000;
/// Most steps in a runbook.
pub const MAX_STEPS: usize = 200;
/// Most IT services of one tenant.
pub const MAX_SERVICES_PER_TENANT: i64 = 200;
/// Most items of one kind in one service, for kinds that are small.
pub const MAX_ITEMS_PER_KIND: i64 = 500;
/// Most runbooks in one service. A runbook may hold ~1 MB of steps, so the cap bounds storage
/// and the size of a list answer.
pub const MAX_RUNBOOKS: i64 = 100;
/// Most recovery runs in one service (each carries a copy of a runbook's steps).
pub const MAX_RUNS: i64 = 200;

/// A rule was broken.
#[derive(Debug, Clone, PartialEq, Eq, Error)]
pub enum DrError {
    /// The input is invalid (422).
    #[error("{0}")]
    Invalid(String),
    /// The state does not allow this (409).
    #[error("{0}")]
    Conflict(String),
}

type Result<T> = std::result::Result<T, DrError>;

fn invalid<T>(msg: impl Into<String>) -> Result<T> {
    Err(DrError::Invalid(msg.into()))
}

/// Checks one text: no NUL (PostgreSQL's jsonb cannot store it), length in characters.
fn text(field: &str, value: &str, min: usize, max: usize) -> Result<()> {
    if value.contains('\0') {
        return invalid(format!("{field}: contains an invalid character"));
    }
    let n = value.trim().chars().count();
    if n < min || value.chars().count() > max {
        return invalid(format!("{field}: length must be between {min} and {max}"));
    }
    Ok(())
}

fn minutes(field: &str, value: Option<u32>, min: u32) -> Result<()> {
    match value {
        Some(v) if !(min..=MAX_MINUTES).contains(&v) => {
            invalid(format!("{field}: must be between {min} and {MAX_MINUTES}"))
        }
        _ => Ok(()),
    }
}

/// How critical an IT service is; tier1 is the most critical.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Criticality {
    /// Most critical.
    Tier1,
    /// High.
    Tier2,
    /// Normal.
    Tier3,
    /// Low.
    Tier4,
}

impl Criticality {
    /// The stored spelling.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Tier1 => "tier1",
            Self::Tier2 => "tier2",
            Self::Tier3 => "tier3",
            Self::Tier4 => "tier4",
        }
    }

    /// Parses the stored spelling.
    pub fn parse(s: &str) -> Option<Self> {
        Some(match s {
            "tier1" => Self::Tier1,
            "tier2" => Self::Tier2,
            "tier3" => Self::Tier3,
            "tier4" => Self::Tier4,
            _ => return None,
        })
    }
}

/// Recovery objectives of an IT service, in minutes.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Objectives {
    /// Recovery time objective.
    pub rto: Option<u32>,
    /// Recovery point objective.
    pub rpo: Option<u32>,
}

/// Body of create and change of an IT service.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct ServiceInput {
    /// Name.
    pub name: String,
    /// Description.
    #[serde(default)]
    pub description: String,
    /// Owner (a name or a team).
    #[serde(default)]
    pub owner: String,
    /// Criticality.
    #[serde(default = "tier3")]
    pub criticality: Criticality,
    /// Maximum tolerable period of disruption.
    pub mtpd_minutes: Option<u32>,
    /// Recovery time objective.
    pub rto_minutes: Option<u32>,
    /// Recovery point objective.
    pub rpo_minutes: Option<u32>,
}

fn tier3() -> Criticality {
    Criticality::Tier3
}

impl ServiceInput {
    /// Validates and trims; `rto ≤ mtpd`.
    pub fn validate(&mut self) -> Result<()> {
        text("name", &self.name, 1, 200)?;
        text("description", &self.description, 0, 4000)?;
        text("owner", &self.owner, 0, 200)?;
        minutes("mtpdMinutes", self.mtpd_minutes, 1)?;
        minutes("rtoMinutes", self.rto_minutes, 1)?;
        minutes("rpoMinutes", self.rpo_minutes, 0)?;
        if let (Some(rto), Some(mtpd)) = (self.rto_minutes, self.mtpd_minutes) {
            if rto > mtpd {
                return invalid("rtoMinutes: must not exceed mtpdMinutes");
            }
        }
        self.name = self.name.trim().to_owned();
        Ok(())
    }

    /// The objectives that elements must stay within.
    pub fn objectives(&self) -> Objectives {
        Objectives {
            rto: self.rto_minutes,
            rpo: self.rpo_minutes,
        }
    }
}

/// The kinds of item of an IT service.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ItemKind {
    /// Part of the service with its own objectives.
    Element,
    /// Something that can take the service down.
    Disruption,
    /// Ordered recovery steps.
    Runbook,
    /// A planned or executed exercise.
    Test,
    /// A follow-up.
    ActionItem,
    /// A declared recovery; written only through the run operations.
    Run,
}

impl ItemKind {
    /// The kind of a path segment of the generic item routes. Runs are not among them.
    pub fn from_path(segment: &str) -> Option<Self> {
        Some(match segment {
            "elements" => Self::Element,
            "disruptions" => Self::Disruption,
            "runbooks" => Self::Runbook,
            "tests" => Self::Test,
            "action-items" => Self::ActionItem,
            _ => return None,
        })
    }

    /// The stored spelling.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Element => "element",
            Self::Disruption => "disruption",
            Self::Runbook => "runbook",
            Self::Test => "test",
            Self::ActionItem => "action_item",
            Self::Run => "run",
        }
    }

    /// Most items of this kind in one IT service.
    pub fn max_per_service(self) -> i64 {
        match self {
            Self::Runbook => MAX_RUNBOOKS,
            Self::Run => MAX_RUNS,
            _ => MAX_ITEMS_PER_KIND,
        }
    }

    /// Name for "not found" and audit.
    pub fn entity(self) -> &'static str {
        match self {
            Self::Element => "element",
            Self::Disruption => "disruption",
            Self::Runbook => "runbook",
            Self::Test => "DR test",
            Self::ActionItem => "action item",
            Self::Run => "recovery run",
        }
    }
}

/// Part of an IT service.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct ElementInput {
    /// Name.
    pub name: String,
    /// Description.
    #[serde(default)]
    pub description: String,
    /// Recovery time objective.
    pub rto_minutes: Option<u32>,
    /// Recovery point objective.
    pub rpo_minutes: Option<u32>,
}

impl ElementInput {
    fn validate(&mut self, service: Objectives) -> Result<()> {
        text("name", &self.name, 1, 200)?;
        text("description", &self.description, 0, 4000)?;
        minutes("rtoMinutes", self.rto_minutes, 1)?;
        minutes("rpoMinutes", self.rpo_minutes, 0)?;
        self.name = self.name.trim().to_owned();
        self.fits(service)
    }

    /// An element's objectives may not exceed its service's.
    pub fn fits(&self, service: Objectives) -> Result<()> {
        if let (Some(e), Some(s)) = (self.rto_minutes, service.rto) {
            if e > s {
                return invalid(format!(
                    "rtoMinutes: {e} exceeds the IT service's RTO of {s} minutes"
                ));
            }
        }
        if let (Some(e), Some(s)) = (self.rpo_minutes, service.rpo) {
            if e > s {
                return invalid(format!(
                    "rpoMinutes: {e} exceeds the IT service's RPO of {s} minutes"
                ));
            }
        }
        Ok(())
    }
}

/// What kind of event a disruption is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[allow(missing_docs)]
pub enum Category {
    CyberAttack,
    HardwareFailure,
    SoftwareFailure,
    DataLoss,
    PowerOutage,
    NetworkOutage,
    NaturalDisaster,
    HumanError,
    SupplierFailure,
    Pandemic,
    Other,
}

/// What is decided to do about a disruption.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Decision {
    /// Not yet assessed.
    Undecided,
    /// Needs a recovery plan.
    DrRequired,
    /// Covered by redundancy.
    HighAvailability,
    /// The risk is accepted.
    Accepted,
    /// Degraded operation is accepted.
    Degraded,
}

/// Something that can take an IT service down.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct DisruptionInput {
    /// Name.
    pub name: String,
    /// Description.
    #[serde(default)]
    pub description: String,
    /// Category.
    pub category: Category,
    /// Likelihood 1 (rare) to 4 (frequent).
    #[serde(default = "two")]
    pub likelihood: u8,
    /// Impact 1 (minor) to 4 (severe).
    #[serde(default = "two")]
    pub impact: u8,
    /// Decision.
    #[serde(default = "undecided")]
    pub decision: Decision,
}

fn two() -> u8 {
    2
}
fn undecided() -> Decision {
    Decision::Undecided
}

impl DisruptionInput {
    fn validate(&mut self) -> Result<()> {
        text("name", &self.name, 1, 200)?;
        text("description", &self.description, 0, 4000)?;
        if !(1..=4).contains(&self.likelihood) || !(1..=4).contains(&self.impact) {
            return invalid("likelihood and impact: must be between 1 and 4");
        }
        self.name = self.name.trim().to_owned();
        Ok(())
    }

    /// Likelihood × impact.
    pub fn risk_score(&self) -> u8 {
        self.likelihood * self.impact
    }
}

/// When in a recovery a step happens.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Phase {
    /// Declare and mobilise.
    Activation,
    /// Restore.
    Recovery,
    /// Return to normal.
    Reconstitution,
}

/// One step of a runbook.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct StepInput {
    /// Assigned by the server when missing.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<Uuid>,
    /// Title.
    pub title: String,
    /// Phase.
    #[serde(default = "recovery")]
    pub phase: Phase,
    /// What to do. Reference secrets, never contain them.
    #[serde(default)]
    pub instructions: String,
    /// Role that does it.
    #[serde(default)]
    pub owner_role: String,
    /// How to tell it worked.
    #[serde(default)]
    pub expected_result: String,
    /// Expected duration.
    pub duration_minutes: Option<u32>,
}

fn recovery() -> Phase {
    Phase::Recovery
}

/// Whether a runbook may be used as the plan.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RunbookStatus {
    /// Being written.
    Draft,
    /// Accepted by the owner.
    Approved,
}

/// Ordered recovery steps.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct RunbookInput {
    /// Name.
    pub name: String,
    /// The disruption it recovers from.
    pub disruption_id: Option<Uuid>,
    /// The element it recovers.
    pub element_id: Option<Uuid>,
    /// Status.
    #[serde(default = "draft")]
    pub status: RunbookStatus,
    /// Steps.
    #[serde(default)]
    pub steps: Vec<StepInput>,
}

fn draft() -> RunbookStatus {
    RunbookStatus::Draft
}

impl RunbookInput {
    fn validate(&mut self) -> Result<()> {
        text("name", &self.name, 1, 200)?;
        if self.steps.len() > MAX_STEPS {
            return invalid(format!("steps: at most {MAX_STEPS}"));
        }
        let mut seen = Vec::new();
        for (i, s) in self.steps.iter_mut().enumerate() {
            let at = |f: &str| format!("steps[{i}].{f}");
            text(&at("title"), &s.title, 1, 200)?;
            text(&at("instructions"), &s.instructions, 0, 4000)?;
            text(&at("ownerRole"), &s.owner_role, 0, 200)?;
            text(&at("expectedResult"), &s.expected_result, 0, 2000)?;
            if s.duration_minutes.is_some_and(|d| d > 100_000) {
                return invalid(format!("{}: too long", at("durationMinutes")));
            }
            s.title = s.title.trim().to_owned();
            let id = *s.id.get_or_insert_with(Uuid::new_v4);
            if seen.contains(&id) {
                return invalid(format!("{}: duplicate step id", at("id")));
            }
            seen.push(id);
        }
        self.name = self.name.trim().to_owned();
        Ok(())
    }
}

/// How an exercise is done.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[allow(missing_docs)]
pub enum TestType {
    Tabletop,
    Walkthrough,
    Simulation,
    Failover,
    FullInterruption,
}

/// Where a DR test is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TestStatus {
    /// Scheduled.
    Planned,
    /// Done; has a date and a result.
    Completed,
    /// Called off.
    Cancelled,
}

/// How an exercise went.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TestResult {
    /// Objectives met.
    Passed,
    /// Partly met.
    Partial,
    /// Not met.
    Failed,
}

/// A planned or executed exercise.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct TestInput {
    /// Name.
    pub name: String,
    /// The disruption it exercises.
    pub disruption_id: Option<Uuid>,
    /// How.
    pub test_type: TestType,
    /// Status.
    #[serde(default = "planned")]
    pub status: TestStatus,
    /// When it is planned.
    pub planned_for: Option<NaiveDate>,
    /// When it was done.
    pub executed_on: Option<NaiveDate>,
    /// Outcome.
    pub result: Option<TestResult>,
    /// Measured recovery time.
    pub measured_rto_minutes: Option<u32>,
    /// Measured data loss.
    pub measured_rpo_minutes: Option<u32>,
    /// Notes.
    #[serde(default)]
    pub notes: String,
}

fn planned() -> TestStatus {
    TestStatus::Planned
}

impl TestInput {
    fn validate(&mut self) -> Result<()> {
        text("name", &self.name, 1, 200)?;
        text("notes", &self.notes, 0, 4000)?;
        minutes("measuredRtoMinutes", self.measured_rto_minutes, 0)?;
        minutes("measuredRpoMinutes", self.measured_rpo_minutes, 0)?;
        let completed = self.status == TestStatus::Completed;
        if completed && (self.executed_on.is_none() || self.result.is_none()) {
            return invalid("a completed DR test needs executedOn and result");
        }
        if !completed
            && (self.result.is_some()
                || self.executed_on.is_some()
                || self.measured_rto_minutes.is_some()
                || self.measured_rpo_minutes.is_some())
        {
            return invalid("result, executedOn and measurements need status completed");
        }
        self.name = self.name.trim().to_owned();
        Ok(())
    }
}

/// How far a follow-up is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ActionStatus {
    /// Not started.
    Open,
    /// Being worked on.
    InProgress,
    /// Finished.
    Done,
}

/// Urgency of a follow-up.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Priority {
    /// Low.
    Low,
    /// Medium.
    Medium,
    /// High.
    High,
}

/// A follow-up with an owner and a due date.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct ActionItemInput {
    /// Title.
    pub title: String,
    /// Description.
    #[serde(default)]
    pub description: String,
    /// Owner.
    #[serde(default)]
    pub owner: String,
    /// Due date.
    pub due_date: Option<NaiveDate>,
    /// Status.
    #[serde(default = "open")]
    pub status: ActionStatus,
    /// Priority.
    #[serde(default = "medium")]
    pub priority: Priority,
}

fn open() -> ActionStatus {
    ActionStatus::Open
}
fn medium() -> Priority {
    Priority::Medium
}

impl ActionItemInput {
    fn validate(&mut self) -> Result<()> {
        text("title", &self.title, 1, 200)?;
        text("description", &self.description, 0, 4000)?;
        text("owner", &self.owner, 0, 200)?;
        self.title = self.title.trim().to_owned();
        Ok(())
    }
}

/// Another item that an input points at, to be checked against the same IT service.
pub type Reference = (ItemKind, Uuid);

/// A validated item, ready to store.
#[derive(Debug, Clone, PartialEq)]
pub struct Normalized {
    /// What to store.
    pub data: Value,
    /// Items it refers to; the caller checks them.
    pub references: Vec<Reference>,
}

fn pack<T: Serialize>(v: &T, references: Vec<Reference>) -> Result<Normalized> {
    let data = serde_json::to_value(v).map_err(|e| DrError::Invalid(e.to_string()))?;
    Ok(Normalized { data, references })
}

/// Parses `body` as the input of `kind`, validates it against the service's objectives and
/// returns the value to store. Unknown fields are rejected. Runs cannot be written this way.
pub fn normalize(kind: ItemKind, body: Value, service: Objectives) -> Result<Normalized> {
    fn parse<T: serde::de::DeserializeOwned>(body: Value) -> Result<T> {
        serde_json::from_value(body).map_err(|e| DrError::Invalid(e.to_string()))
    }
    let refs = |d: Option<Uuid>, e: Option<Uuid>| {
        let mut r = Vec::new();
        if let Some(id) = d {
            r.push((ItemKind::Disruption, id));
        }
        if let Some(id) = e {
            r.push((ItemKind::Element, id));
        }
        r
    };
    match kind {
        ItemKind::Element => {
            let mut v: ElementInput = parse(body)?;
            v.validate(service)?;
            pack(&v, vec![])
        }
        ItemKind::Disruption => {
            let mut v: DisruptionInput = parse(body)?;
            v.validate()?;
            pack(&v, vec![])
        }
        ItemKind::Runbook => {
            let mut v: RunbookInput = parse(body)?;
            v.validate()?;
            let r = refs(v.disruption_id, v.element_id);
            pack(&v, r)
        }
        ItemKind::Test => {
            let mut v: TestInput = parse(body)?;
            v.validate()?;
            let r = refs(v.disruption_id, None);
            pack(&v, r)
        }
        ItemKind::ActionItem => {
            let mut v: ActionItemInput = parse(body)?;
            v.validate()?;
            pack(&v, vec![])
        }
        ItemKind::Run => invalid("recovery runs are written through declare, transition and close"),
    }
}

/// State of one step of a recovery run.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StepState {
    /// Not started.
    Pending,
    /// Being done.
    InProgress,
    /// Finished.
    Done,
    /// Did not work.
    Failed,
    /// Deliberately not done.
    Skipped,
}

impl StepState {
    /// Whether the machine allows `self → to`.
    pub fn can_move_to(self, to: Self) -> bool {
        use StepState::*;
        matches!(
            (self, to),
            (Pending, InProgress)
                | (Pending, Skipped)
                | (InProgress, Done)
                | (InProgress, Failed)
                | (Failed, InProgress)
                | (Failed, Skipped)
        )
    }
}

/// A step of a run: a copy of the runbook's step plus its state.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunStep {
    /// Step id (the runbook's).
    pub id: Uuid,
    /// Title.
    pub title: String,
    /// Phase.
    pub phase: Phase,
    /// Instructions.
    pub instructions: String,
    /// Role.
    pub owner_role: String,
    /// Expected result.
    pub expected_result: String,
    /// State.
    pub state: StepState,
    /// Why it failed or was skipped, or any remark.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
    /// Last change.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub updated_at: Option<DateTime<Utc>>,
    /// Who made it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub updated_by: Option<String>,
}

/// Whether a run is going.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RunStatus {
    /// Being worked.
    Active,
    /// Done.
    Closed,
}

/// How a closed run ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Outcome {
    /// Every step done or skipped.
    Completed,
    /// Closed with steps open or failed.
    Aborted,
}

/// A declared recovery.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Run {
    /// The runbook it was declared from.
    pub runbook_id: Uuid,
    /// Its name at that time.
    pub runbook_name: String,
    /// Status.
    pub status: RunStatus,
    /// Outcome once closed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub outcome: Option<Outcome>,
    /// Who declared it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub declared_by: Option<String>,
    /// When.
    pub declared_at: DateTime<Utc>,
    /// When it was closed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub closed_at: Option<DateTime<Utc>>,
    /// What was learned.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lessons_learned: Option<String>,
    /// Snapshot of the runbook's steps with their states.
    pub steps: Vec<RunStep>,
}

impl Run {
    /// Declares a run from a snapshot of `runbook`.
    pub fn declare(
        runbook_id: Uuid,
        runbook: &RunbookInput,
        by: Option<&str>,
        now: DateTime<Utc>,
    ) -> Result<Self> {
        if runbook.steps.is_empty() {
            return invalid("the runbook has no steps");
        }
        let steps = runbook
            .steps
            .iter()
            .map(|s| {
                Ok(RunStep {
                    id: s
                        .id
                        .ok_or_else(|| DrError::Invalid("a runbook step has no id".into()))?,
                    title: s.title.clone(),
                    phase: s.phase,
                    instructions: s.instructions.clone(),
                    owner_role: s.owner_role.clone(),
                    expected_result: s.expected_result.clone(),
                    state: StepState::Pending,
                    note: None,
                    updated_at: None,
                    updated_by: None,
                })
            })
            .collect::<Result<Vec<_>>>()?;
        Ok(Self {
            runbook_id,
            runbook_name: runbook.name.clone(),
            status: RunStatus::Active,
            outcome: None,
            declared_by: by.map(str::to_owned),
            declared_at: now,
            closed_at: None,
            lessons_learned: None,
            steps,
        })
    }

    /// Moves one step. `failed` and `skipped` need a note.
    pub fn transition(
        &mut self,
        step: Uuid,
        to: StepState,
        note: Option<String>,
        by: Option<&str>,
        now: DateTime<Utc>,
    ) -> Result<()> {
        if self.status != RunStatus::Active {
            return Err(DrError::Conflict("the recovery run is closed".into()));
        }
        if let Some(n) = &note {
            text("note", n, 0, 2000)?;
        }
        let s = self
            .steps
            .iter_mut()
            .find(|s| s.id == step)
            .ok_or_else(|| DrError::Invalid("no such step in this run".into()))?;
        if !s.state.can_move_to(to) {
            return Err(DrError::Conflict(format!(
                "a step cannot go from {:?} to {to:?}",
                s.state
            )));
        }
        let note = note.map(|n| n.trim().to_owned()).filter(|n| !n.is_empty());
        if matches!(to, StepState::Failed | StepState::Skipped) && note.is_none() {
            return invalid("note: say why the step failed or was skipped");
        }
        s.state = to;
        if note.is_some() {
            s.note = note;
        }
        s.updated_at = Some(now);
        s.updated_by = by.map(str::to_owned);
        Ok(())
    }

    /// Closes the run; the outcome depends on the steps.
    pub fn close(&mut self, lessons: Option<String>, now: DateTime<Utc>) -> Result<()> {
        if self.status != RunStatus::Active {
            return Err(DrError::Conflict("the recovery run is closed".into()));
        }
        if let Some(l) = &lessons {
            text("lessonsLearned", l, 0, 8000)?;
        }
        let all = self
            .steps
            .iter()
            .all(|s| matches!(s.state, StepState::Done | StepState::Skipped));
        self.status = RunStatus::Closed;
        self.outcome = Some(if all {
            Outcome::Completed
        } else {
            Outcome::Aborted
        });
        self.closed_at = Some(now);
        self.lessons_learned = lessons
            .map(|l| l.trim().to_owned())
            .filter(|l| !l.is_empty());
        Ok(())
    }
}

/// A hole in the plan.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Gap {
    /// Stable code.
    pub code: &'static str,
    /// What to do.
    pub message: String,
}

/// Readiness of one IT service.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Readiness {
    /// 0 to 100.
    pub score: u8,
    /// What is missing.
    pub gaps: Vec<Gap>,
}

/// What readiness is computed from. Items come with their ids.
pub struct ReadinessInput<'a> {
    /// The service's objectives.
    pub objectives: Objectives,
    /// Its disruptions.
    pub disruptions: &'a [(Uuid, DisruptionInput)],
    /// Its runbooks.
    pub runbooks: &'a [(Uuid, RunbookInput)],
    /// Its DR tests.
    pub tests: &'a [(Uuid, TestInput)],
    /// Its action items.
    pub actions: &'a [(Uuid, ActionItemInput)],
    /// Today.
    pub today: NaiveDate,
}

/// A passed test counts for a year.
const TEST_VALIDITY_DAYS: i64 = 365;

fn share(part: usize, whole: usize, points: u32) -> u32 {
    if whole == 0 {
        0
    } else {
        points * part as u32 / whole as u32
    }
}

/// Computes the readiness score and its gaps.
pub fn readiness(i: &ReadinessInput<'_>) -> Readiness {
    let mut score = 0;
    let mut gaps = Vec::new();
    let mut gap = |code, message: String| gaps.push(Gap { code, message });

    if i.objectives.rto.is_some() && i.objectives.rpo.is_some() {
        score += 20;
    } else {
        gap(
            "no_objectives",
            "Set the RTO and RPO of the IT service.".into(),
        );
    }

    let total = i.disruptions.len();
    let decided = i
        .disruptions
        .iter()
        .filter(|(_, d)| d.decision != Decision::Undecided)
        .count();
    if total == 0 {
        gap(
            "no_disruptions",
            "Add the disruptions that can hit the IT service.".into(),
        );
    } else if decided < total {
        gap(
            "undecided_disruptions",
            format!("{} disruption(s) have no decision yet.", total - decided),
        );
    }
    score += share(decided, total, 20);

    let needing: Vec<Uuid> = i
        .disruptions
        .iter()
        .filter(|(_, d)| d.decision == Decision::DrRequired)
        .map(|(id, _)| *id)
        .collect();
    let all_decided = total > 0 && decided == total;
    if needing.is_empty() {
        // Nothing needs a plan: full marks, but only once every disruption is decided.
        if all_decided {
            score += 40;
        }
    } else {
        let covered = needing
            .iter()
            .filter(|id| {
                i.runbooks.iter().any(|(_, r)| {
                    r.status == RunbookStatus::Approved && r.disruption_id == Some(**id)
                })
            })
            .count();
        if covered < needing.len() {
            gap(
                "missing_runbook",
                format!(
                    "{} disruption(s) that need DR have no approved runbook.",
                    needing.len() - covered
                ),
            );
        }
        score += share(covered, needing.len(), 20);
        let oldest = i.today - Duration::days(TEST_VALIDITY_DAYS);
        let tested = needing
            .iter()
            .filter(|id| {
                i.tests.iter().any(|(_, t)| {
                    t.disruption_id == Some(**id)
                        && t.status == TestStatus::Completed
                        && t.result == Some(TestResult::Passed)
                        && t.executed_on.is_some_and(|d| d >= oldest)
                })
            })
            .count();
        if tested < needing.len() {
            gap(
                "untested",
                format!(
                    "{} disruption(s) that need DR have no passed test in the last year.",
                    needing.len() - tested
                ),
            );
        }
        score += share(tested, needing.len(), 20);
    }

    let last = i
        .tests
        .iter()
        .filter(|(_, t)| t.status == TestStatus::Completed && t.measured_rto_minutes.is_some())
        .max_by_key(|(_, t)| t.executed_on);
    match (last, i.objectives.rto) {
        (Some((_, t)), Some(rto)) if t.measured_rto_minutes.unwrap_or(u32::MAX) <= rto => {
            score += 10
        }
        (Some(_), Some(_)) => gap(
            "rto_exceeded",
            "The last measured recovery time is above the RTO.".into(),
        ),
        _ => gap(
            "no_measured_rto",
            "Measure the recovery time in a DR test.".into(),
        ),
    }

    let overdue = i
        .actions
        .iter()
        .filter(|(_, a)| a.status != ActionStatus::Done && a.due_date.is_some_and(|d| d < i.today))
        .count();
    if overdue == 0 {
        score += 10;
    } else {
        gap(
            "overdue_actions",
            format!("{overdue} action item(s) are overdue."),
        );
    }

    Readiness {
        score: score.min(100) as u8,
        gaps,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn obj(rto: u32, rpo: u32) -> Objectives {
        Objectives {
            rto: Some(rto),
            rpo: Some(rpo),
        }
    }

    #[test]
    fn service_rto_must_not_exceed_mtpd() {
        let mut s: ServiceInput =
            serde_json::from_value(json!({"name": "ERP", "rtoMinutes": 120, "mtpdMinutes": 60}))
                .unwrap();
        assert!(matches!(s.validate(), Err(DrError::Invalid(_))));
        s.rto_minutes = Some(60);
        s.validate().unwrap();
    }

    #[test]
    fn unknown_fields_and_nul_are_rejected() {
        let e = normalize(
            ItemKind::Element,
            json!({"name": "db", "tenantId": "x"}),
            obj(1, 1),
        );
        assert!(e.is_err());
        let e = normalize(
            ItemKind::Element,
            json!({"name": "a\u{0}b"}),
            Objectives::default(),
        );
        assert!(e.is_err());
    }

    #[test]
    fn element_objectives_stay_within_the_service() {
        let ok = normalize(
            ItemKind::Element,
            json!({"name": "db", "rtoMinutes": 30, "rpoMinutes": 5}),
            obj(60, 15),
        );
        assert!(ok.is_ok());
        let bad = normalize(
            ItemKind::Element,
            json!({"name": "db", "rtoMinutes": 90}),
            obj(60, 15),
        );
        assert!(matches!(bad, Err(DrError::Invalid(m)) if m.contains("RTO")));
    }

    #[test]
    fn runbook_steps_get_ids_and_references_are_reported() {
        let d = Uuid::new_v4();
        let n = normalize(
            ItemKind::Runbook,
            json!({"name": "Restore", "disruptionId": d, "steps": [{"title": "a"}, {"title": "b"}]}),
            Objectives::default(),
        )
        .unwrap();
        assert_eq!(n.references, vec![(ItemKind::Disruption, d)]);
        let rb: RunbookInput = serde_json::from_value(n.data).unwrap();
        assert!(rb.steps.iter().all(|s| s.id.is_some()));
        assert_ne!(rb.steps[0].id, rb.steps[1].id);
    }

    #[test]
    fn test_status_rules() {
        let bad = normalize(
            ItemKind::Test,
            json!({"name": "t", "testType": "tabletop", "status": "completed"}),
            Objectives::default(),
        );
        assert!(bad.is_err());
        let bad = normalize(
            ItemKind::Test,
            json!({"name": "t", "testType": "tabletop", "result": "passed"}),
            Objectives::default(),
        );
        assert!(bad.is_err());
    }

    #[test]
    fn heavy_kinds_have_lower_caps() {
        assert!(ItemKind::Runbook.max_per_service() < ItemKind::Element.max_per_service());
        assert!(ItemKind::Run.max_per_service() < ItemKind::Element.max_per_service());
    }

    #[test]
    fn runs_cannot_be_written_generically() {
        assert!(normalize(ItemKind::Run, json!({}), Objectives::default()).is_err());
        assert!(ItemKind::from_path("runs").is_none());
    }

    fn run() -> Run {
        let mut rb: RunbookInput =
            serde_json::from_value(json!({"name": "R", "steps": [{"title": "a"}, {"title": "b"}]}))
                .unwrap();
        rb.validate().unwrap();
        Run::declare(Uuid::new_v4(), &rb, Some("u"), Utc::now()).unwrap()
    }

    #[test]
    fn run_state_machine() {
        let mut r = run();
        let (a, b) = (r.steps[0].id, r.steps[1].id);
        let now = Utc::now();
        // pending -> done is not allowed
        assert!(matches!(
            r.transition(a, StepState::Done, None, None, now),
            Err(DrError::Conflict(_))
        ));
        r.transition(a, StepState::InProgress, None, Some("u"), now)
            .unwrap();
        // failed needs a note
        assert!(matches!(
            r.transition(a, StepState::Failed, None, None, now),
            Err(DrError::Invalid(_))
        ));
        r.transition(a, StepState::Failed, Some("disk".into()), None, now)
            .unwrap();
        r.transition(a, StepState::InProgress, None, None, now)
            .unwrap();
        r.transition(a, StepState::Done, None, None, now).unwrap();
        // done is terminal
        assert!(r
            .transition(a, StepState::InProgress, None, None, now)
            .is_err());
        // unknown step
        assert!(r
            .transition(Uuid::new_v4(), StepState::InProgress, None, None, now)
            .is_err());
        // closing with an open step aborts
        r.close(Some(" lesson ".into()), now).unwrap();
        assert_eq!(r.outcome, Some(Outcome::Aborted));
        assert_eq!(r.lessons_learned.as_deref(), Some("lesson"));
        // closed runs accept nothing
        assert!(matches!(
            r.transition(b, StepState::InProgress, None, None, now),
            Err(DrError::Conflict(_))
        ));
        assert!(matches!(r.close(None, now), Err(DrError::Conflict(_))));
    }

    #[test]
    fn run_completes_when_all_done_or_skipped() {
        let mut r = run();
        let now = Utc::now();
        let (a, b) = (r.steps[0].id, r.steps[1].id);
        r.transition(a, StepState::InProgress, None, None, now)
            .unwrap();
        r.transition(a, StepState::Done, None, None, now).unwrap();
        r.transition(b, StepState::Skipped, Some("n/a".into()), None, now)
            .unwrap();
        r.close(None, now).unwrap();
        assert_eq!(r.outcome, Some(Outcome::Completed));
    }

    #[test]
    fn empty_runbook_cannot_be_declared() {
        let rb = RunbookInput {
            name: "x".into(),
            disruption_id: None,
            element_id: None,
            status: RunbookStatus::Draft,
            steps: vec![],
        };
        assert!(Run::declare(Uuid::new_v4(), &rb, None, Utc::now()).is_err());
    }

    fn disruption(decision: Decision) -> (Uuid, DisruptionInput) {
        (
            Uuid::new_v4(),
            DisruptionInput {
                name: "d".into(),
                description: String::new(),
                category: Category::Other,
                likelihood: 2,
                impact: 3,
                decision,
            },
        )
    }

    #[test]
    fn empty_service_is_barely_ready() {
        let r = readiness(&ReadinessInput {
            objectives: Objectives::default(),
            disruptions: &[],
            runbooks: &[],
            tests: &[],
            actions: &[],
            today: NaiveDate::from_ymd_opt(2026, 1, 1).unwrap(),
        });
        assert_eq!(r.score, 10);
        assert!(r.gaps.iter().any(|g| g.code == "no_disruptions"));
    }

    #[test]
    fn fully_covered_service_scores_100() {
        let d = disruption(Decision::DrRequired);
        let today = NaiveDate::from_ymd_opt(2026, 6, 1).unwrap();
        let rb = RunbookInput {
            name: "r".into(),
            disruption_id: Some(d.0),
            element_id: None,
            status: RunbookStatus::Approved,
            steps: vec![],
        };
        let t = TestInput {
            name: "t".into(),
            disruption_id: Some(d.0),
            test_type: TestType::Simulation,
            status: TestStatus::Completed,
            planned_for: None,
            executed_on: Some(today - Duration::days(30)),
            result: Some(TestResult::Passed),
            measured_rto_minutes: Some(40),
            measured_rpo_minutes: Some(1),
            notes: String::new(),
        };
        let r = readiness(&ReadinessInput {
            objectives: obj(60, 15),
            disruptions: &[d],
            runbooks: &[(Uuid::new_v4(), rb)],
            tests: &[(Uuid::new_v4(), t)],
            actions: &[],
            today,
        });
        assert_eq!(r.score, 100, "{:?}", r.gaps);
        assert!(r.gaps.is_empty());
    }

    #[test]
    fn stale_test_and_overdue_action_lower_the_score() {
        let d = disruption(Decision::DrRequired);
        let today = NaiveDate::from_ymd_opt(2026, 6, 1).unwrap();
        let a = ActionItemInput {
            title: "fix".into(),
            description: String::new(),
            owner: String::new(),
            due_date: Some(today - Duration::days(1)),
            status: ActionStatus::Open,
            priority: Priority::High,
        };
        let r = readiness(&ReadinessInput {
            objectives: obj(60, 15),
            disruptions: &[d],
            runbooks: &[],
            tests: &[],
            actions: &[(Uuid::new_v4(), a)],
            today,
        });
        let codes: Vec<_> = r.gaps.iter().map(|g| g.code).collect();
        assert_eq!(r.score, 40);
        assert!(codes.contains(&"missing_runbook") && codes.contains(&"untested"));
        assert!(codes.contains(&"overdue_actions"));
    }
}
