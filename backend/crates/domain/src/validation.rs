//! Model validation (FR-012). See docs/specification/02-domain-model.md#invariants.

use std::collections::{HashMap, HashSet, VecDeque};

use uuid::Uuid;

use crate::expr::{check_action, check_guard};
use crate::graph::{
    ModelGraph, StateKind, Variable, VariableType, MAX_PARAMETERS, MAX_PARTITION_ITEMS,
    MAX_SHARED_STATE_LEN,
};

/// Severity of a validation issue.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Severity {
    /// Blocks test generation.
    Error,
    /// Informational.
    Warning,
}

impl Severity {
    /// Wire representation.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Error => "error",
            Self::Warning => "warning",
        }
    }
}

/// Problem found in a model.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ValidationIssue {
    /// Severity.
    pub severity: Severity,
    /// Stable machine-readable code.
    pub code: &'static str,
    /// Human-readable message.
    pub message: String,
    /// Affected state.
    pub state_id: Option<Uuid>,
    /// Affected transition.
    pub transition_id: Option<Uuid>,
}

impl ValidationIssue {
    fn error(code: &'static str, message: String) -> Self {
        Self {
            severity: Severity::Error,
            code,
            message,
            state_id: None,
            transition_id: None,
        }
    }

    fn warning(code: &'static str, message: String) -> Self {
        Self {
            severity: Severity::Warning,
            ..Self::error(code, message)
        }
    }

    fn at_state(mut self, id: Uuid) -> Self {
        self.state_id = Some(id);
        self
    }

    fn at_transition(mut self, id: Uuid) -> Self {
        self.transition_id = Some(id);
        self
    }
}

/// Issues that make a graph structurally unusable (duplicate ids, dangling references).
/// These are rejected on save; all other issues are reported by [`validate`] only.
pub fn structural_issues(graph: &ModelGraph) -> Vec<ValidationIssue> {
    let mut issues = Vec::new();
    let mut ids = HashSet::new();
    for s in &graph.states {
        if !ids.insert(s.id) {
            issues.push(
                ValidationIssue::error("DUPLICATE_ID", format!("duplicate id {}", s.id))
                    .at_state(s.id),
            );
        }
    }
    let state_ids: HashSet<Uuid> = graph.states.iter().map(|s| s.id).collect();
    for t in &graph.transitions {
        if !ids.insert(t.id) {
            issues.push(
                ValidationIssue::error("DUPLICATE_ID", format!("duplicate id {}", t.id))
                    .at_transition(t.id),
            );
        }
        for end in [t.from, t.to] {
            if !state_ids.contains(&end) {
                issues.push(
                    ValidationIssue::error(
                        "UNKNOWN_STATE",
                        format!("transition '{}' references unknown state {end}", t.event),
                    )
                    .at_transition(t.id),
                );
            }
        }
    }
    issues
}

/// A shared state key is trimmed text of at most `MAX_SHARED_STATE_LEN` characters and may
/// appear on one state of a model only (ADR 0030).
fn shared_state_issues(graph: &ModelGraph, issues: &mut Vec<ValidationIssue>) {
    let mut keys: HashSet<&str> = HashSet::new();
    for s in &graph.states {
        let Some(key) = s.shared_state.as_deref() else {
            continue;
        };
        let bad = |m: String| ValidationIssue::error("BAD_SHARED_STATE", m).at_state(s.id);
        if key.trim().is_empty() || key.chars().count() > MAX_SHARED_STATE_LEN {
            issues.push(bad(format!(
                "the shared state key of '{}' must have 1 to {MAX_SHARED_STATE_LEN} characters",
                s.name
            )));
        } else if !keys.insert(key) {
            issues.push(bad(format!(
                "the shared state key '{key}' is on two states of this model; it may be on one"
            )));
        }
    }
}

/// Partition issues of a variable list: per-variable checks and the parameter limit.
pub fn partition_issues_of(variables: &[Variable]) -> Vec<ValidationIssue> {
    let mut issues = Vec::new();
    for v in variables {
        partition_issues(v, &mut issues);
    }
    if variables
        .iter()
        .filter(|v| !v.partitions.is_empty())
        .count()
        > MAX_PARAMETERS
    {
        issues.push(ValidationIssue::error(
            "BAD_PARTITION",
            format!("at most {MAX_PARAMETERS} variables may have partitions"),
        ));
    }
    issues
}

/// Checks the partitions of one variable (ADR 0026): names, types, ranges that do not overlap
/// and the size limits.
fn partition_issues(v: &Variable, issues: &mut Vec<ValidationIssue>) {
    if v.partitions.is_empty() {
        return;
    }
    let bad = |message: String| ValidationIssue::error("BAD_PARTITION", message);
    if v.partitions.len() > MAX_PARTITION_ITEMS {
        issues.push(bad(format!(
            "'{}' has more than {MAX_PARTITION_ITEMS} partitions",
            v.name
        )));
        return;
    }
    let mut names = HashSet::new();
    let mut ranges: Vec<(i64, i64, &str)> = Vec::new();
    for p in &v.partitions {
        if p.name.trim().is_empty() {
            issues.push(bad(format!("a partition of '{}' has no name", v.name)));
        } else if !names.insert(p.name.as_str()) {
            issues.push(bad(format!(
                "'{}' has two partitions named '{}'",
                v.name, p.name
            )));
        }
        match v.var_type {
            VariableType::Integer => match (p.min, p.max) {
                (Some(lo), Some(hi)) if lo <= hi => ranges.push((lo, hi, p.name.as_str())),
                (Some(_), Some(_)) => issues.push(bad(format!(
                    "partition '{}' of '{}' has min greater than max",
                    p.name, v.name
                ))),
                _ => issues.push(bad(format!(
                    "partition '{}' of '{}' needs both min and max",
                    p.name, v.name
                ))),
            },
            VariableType::String | VariableType::Boolean => {
                let fits = |x: &serde_json::Value| match v.var_type {
                    VariableType::Boolean => x.is_boolean(),
                    _ => x.is_string(),
                };
                if p.values.is_empty() || p.values.len() > MAX_PARTITION_ITEMS {
                    issues.push(bad(format!(
                        "partition '{}' of '{}' needs between 1 and {MAX_PARTITION_ITEMS} values",
                        p.name, v.name
                    )));
                } else if !p.values.iter().all(fits) {
                    issues.push(bad(format!(
                        "partition '{}' of '{}' has a value that does not match the type",
                        p.name, v.name
                    )));
                }
                if p.min.is_some() || p.max.is_some() {
                    issues.push(bad(format!(
                        "partition '{}' of '{}' uses min/max, which only integers take",
                        p.name, v.name
                    )));
                }
            }
        }
    }
    ranges.sort();
    for pair in ranges.windows(2) {
        if pair[1].0 <= pair[0].1 {
            issues.push(bad(format!(
                "partitions '{}' and '{}' of '{}' overlap",
                pair[0].2, pair[1].2, v.name
            )));
        }
    }
}

/// Validates a model graph; an empty result means valid.
pub fn validate(graph: &ModelGraph) -> Vec<ValidationIssue> {
    let mut issues = structural_issues(graph);

    let mut names = HashSet::new();
    for v in &graph.variables {
        if !names.insert(v.name.as_str()) {
            issues.push(ValidationIssue::error(
                "BAD_VARIABLE",
                format!("duplicate variable '{}'", v.name),
            ));
        }
        if v.initial_value().is_none() {
            issues.push(ValidationIssue::error(
                "BAD_VARIABLE",
                format!("initial value of '{}' does not match its type", v.name),
            ));
        }
        partition_issues(v, &mut issues);
    }
    shared_state_issues(graph, &mut issues);
    if graph
        .variables
        .iter()
        .filter(|v| !v.partitions.is_empty())
        .count()
        > MAX_PARAMETERS
    {
        issues.push(ValidationIssue::error(
            "BAD_PARTITION",
            format!("at most {MAX_PARAMETERS} variables may have partitions"),
        ));
    }

    let initial: Vec<_> = graph
        .states
        .iter()
        .filter(|s| s.kind == StateKind::Initial)
        .collect();
    match initial.len() {
        0 => issues.push(ValidationIssue::error(
            "NO_INITIAL_STATE",
            "model has no initial state".into(),
        )),
        1 => {}
        _ => {
            for s in &initial[1..] {
                issues.push(
                    ValidationIssue::error(
                        "MULTIPLE_INITIAL_STATES",
                        format!("state '{}' is an additional initial state", s.name),
                    )
                    .at_state(s.id),
                );
            }
        }
    }

    for t in &graph.transitions {
        if let Some(g) = t.guard.as_deref().filter(|g| !g.trim().is_empty()) {
            if let Err(e) = check_guard(g, &graph.variables) {
                issues.push(
                    ValidationIssue::error("BAD_GUARD", format!("guard of '{}': {e}", t.event))
                        .at_transition(t.id),
                );
            }
        }
        if let Some(a) = t.action.as_deref() {
            if let Err(e) = check_action(a, &graph.variables) {
                issues.push(
                    ValidationIssue::error("BAD_ACTION", format!("action of '{}': {e}", t.event))
                        .at_transition(t.id),
                );
            }
        }
    }

    if let [start] = initial[..] {
        let mut out: HashMap<Uuid, Vec<Uuid>> = HashMap::new();
        for t in &graph.transitions {
            out.entry(t.from).or_default().push(t.to);
        }
        let mut seen = HashSet::from([start.id]);
        let mut queue = VecDeque::from([start.id]);
        while let Some(s) = queue.pop_front() {
            for next in out.get(&s).into_iter().flatten() {
                if seen.insert(*next) {
                    queue.push_back(*next);
                }
            }
        }
        for s in &graph.states {
            if !seen.contains(&s.id) {
                issues.push(
                    ValidationIssue::warning(
                        "UNREACHABLE_STATE",
                        format!("state '{}' is not reachable from the initial state", s.name),
                    )
                    .at_state(s.id),
                );
            }
        }
    }

    let has_outgoing: HashSet<Uuid> = graph.transitions.iter().map(|t| t.from).collect();
    for s in &graph.states {
        if s.kind != StateKind::Final && !has_outgoing.contains(&s.id) {
            issues.push(
                ValidationIssue::warning(
                    "DEAD_END",
                    format!("non-final state '{}' has no outgoing transitions", s.name),
                )
                .at_state(s.id),
            );
        }
    }

    issues
}

/// True if any issue has error severity.
pub fn has_errors(issues: &[ValidationIssue]) -> bool {
    issues.iter().any(|i| i.severity == Severity::Error)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::graph::{State, Transition, Variable, VariableType};

    fn state(name: &str, kind: StateKind) -> State {
        State {
            id: Uuid::new_v4(),
            name: name.into(),
            description: None,
            kind,
            position: None,
            requirements: Vec::new(),
            shared_state: None,
        }
    }

    fn transition(from: &State, to: &State, event: &str) -> Transition {
        Transition {
            id: Uuid::new_v4(),
            from: from.id,
            to: to.id,
            event: event.into(),
            guard: None,
            action: None,
            expected: None,
            weight: None,
            requirements: Vec::new(),
        }
    }

    fn codes(issues: &[ValidationIssue]) -> Vec<&'static str> {
        issues.iter().map(|i| i.code).collect()
    }

    fn int_var(parts: Vec<(&str, bool, i64, i64)>) -> Variable {
        Variable {
            name: "n".into(),
            var_type: VariableType::Integer,
            initial: None,
            partitions: parts
                .into_iter()
                .map(|(name, valid, lo, hi)| crate::graph::Partition {
                    name: name.into(),
                    valid,
                    min: Some(lo),
                    max: Some(hi),
                    values: vec![],
                })
                .collect(),
        }
    }

    fn partition_codes(v: Variable) -> Vec<&'static str> {
        let a = state("A", StateKind::Initial);
        let b = state("B", StateKind::Final);
        let g = ModelGraph {
            transitions: vec![transition(&a, &b, "go")],
            states: vec![a, b],
            variables: vec![v],
        };
        codes(&validate(&g))
    }

    #[test]
    fn partitions_must_have_names_ranges_in_order_and_no_overlap() {
        assert!(partition_codes(int_var(vec![
            ("low", false, 0, 17),
            ("adult", true, 18, 65)
        ]))
        .is_empty());
        for bad in [
            vec![("a", true, 0, 10), ("b", true, 10, 20)], // overlap at 10
            vec![("a", true, 5, 1)],                       // min > max
            vec![("a", true, 0, 1), ("a", true, 5, 6)],    // duplicate name
            vec![("", true, 0, 1)],                        // no name
        ] {
            assert!(
                partition_codes(int_var(bad.clone())).contains(&"BAD_PARTITION"),
                "{bad:?}"
            );
        }
        // Strings and booleans take values of their type, and no range.
        let mut s = Variable {
            name: "role".into(),
            var_type: VariableType::String,
            initial: None,
            partitions: vec![crate::graph::Partition {
                name: "known".into(),
                valid: true,
                min: None,
                max: None,
                values: vec![serde_json::json!("admin"), serde_json::json!(3)],
            }],
        };
        assert!(partition_codes(s.clone()).contains(&"BAD_PARTITION"));
        s.partitions[0].values = vec![serde_json::json!("admin")];
        assert!(partition_codes(s).is_empty());
    }

    mod properties {
        use super::*;
        use proptest::prelude::*;

        fn kind() -> impl Strategy<Value = StateKind> {
            prop_oneof![
                Just(StateKind::Initial),
                Just(StateKind::Normal),
                Just(StateKind::Final)
            ]
        }

        proptest! {
            /// Validation never panics, is deterministic, and reports the initial-state
            /// errors exactly when the number of initial states is not one.
            #[test]
            fn initial_state_errors_match_the_count(
                kinds in proptest::collection::vec(kind(), 0..8),
                edges in proptest::collection::vec((0usize..8, 0usize..8), 0..16),
            ) {
                let states: Vec<State> = kinds
                    .iter()
                    .enumerate()
                    .map(|(i, k)| state(&format!("S{i}"), *k))
                    .collect();
                let transitions: Vec<Transition> = edges
                    .iter()
                    .filter(|(a, b)| *a < states.len() && *b < states.len())
                    .enumerate()
                    .map(|(i, (a, b))| transition(&states[*a], &states[*b], &format!("e{i}")))
                    .collect();
                let g = ModelGraph { states, transitions, variables: vec![] };
                let first = codes(&validate(&g));
                prop_assert_eq!(&first, &codes(&validate(&g)));
                let initial = kinds.iter().filter(|k| **k == StateKind::Initial).count();
                prop_assert_eq!(first.contains(&"NO_INITIAL_STATE"), initial == 0);
                prop_assert_eq!(first.contains(&"MULTIPLE_INITIAL_STATES"), initial > 1);
            }
        }
    }

    #[test]
    fn fr012_valid_model_has_no_issues() {
        let a = state("A", StateKind::Initial);
        let b = state("B", StateKind::Final);
        let g = ModelGraph {
            transitions: vec![transition(&a, &b, "go")],
            states: vec![a, b],
            variables: vec![],
        };
        assert!(validate(&g).is_empty());
    }

    #[test]
    fn fr012_reports_initial_reachability_and_dead_ends() {
        let a = state("A", StateKind::Initial);
        let b = state("B", StateKind::Normal);
        let c = state("C", StateKind::Initial);
        let g = ModelGraph {
            transitions: vec![transition(&a, &b, "go")],
            states: vec![a, b, c],
            variables: vec![],
        };
        let c = codes(&validate(&g));
        assert!(c.contains(&"MULTIPLE_INITIAL_STATES"));
        assert!(c.contains(&"DEAD_END"));
        assert!(!c.contains(&"UNREACHABLE_STATE"));

        let g = ModelGraph {
            states: vec![state("X", StateKind::Normal)],
            ..Default::default()
        };
        assert!(codes(&validate(&g)).contains(&"NO_INITIAL_STATE"));
    }

    #[test]
    fn fr012_reports_unreachable_state() {
        let a = state("A", StateKind::Initial);
        let b = state("B", StateKind::Final);
        let c = state("C", StateKind::Final);
        let g = ModelGraph {
            transitions: vec![transition(&a, &b, "go")],
            states: vec![a, b, c],
            variables: vec![],
        };
        assert_eq!(codes(&validate(&g)), vec!["UNREACHABLE_STATE"]);
    }

    #[test]
    fn fr012_reports_bad_expressions_and_dangling_references() {
        let a = state("A", StateKind::Initial);
        let b = state("B", StateKind::Final);
        let mut t = transition(&a, &b, "go");
        t.guard = Some("n >".into());
        t.action = Some("n = true".into());
        let mut dangling = transition(&a, &b, "bad");
        dangling.to = Uuid::new_v4();
        let g = ModelGraph {
            transitions: vec![t, dangling],
            states: vec![a, b],
            variables: vec![Variable {
                name: "n".into(),
                var_type: VariableType::Integer,
                initial: None,
                partitions: Vec::new(),
            }],
        };
        let issues = validate(&g);
        let c = codes(&issues);
        assert!(c.contains(&"BAD_GUARD"));
        assert!(c.contains(&"BAD_ACTION"));
        assert!(c.contains(&"UNKNOWN_STATE"));
        assert!(has_errors(&issues));
        assert_eq!(codes(&structural_issues(&g)), vec!["UNKNOWN_STATE"]);
    }
}
