//! Use cases and their misuse view (09-threat-modeling.md, "Use cases").
//!
//! A use case is an actor's sequence of steps; a step can name the component or the data flow it uses. The misuse
//! view reads the threats that already target those elements, so an analyst sees where a step has none yet.

use std::collections::HashSet;

use serde::{Deserialize, Serialize};
use uuid::Uuid;

use super::{TargetKind, Threat};

/// Most steps in a use case.
pub const MAX_STEPS: usize = 50;

/// One step of a use case.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Step {
    /// What happens.
    pub text: String,
    /// The component the step uses.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub component_id: Option<Uuid>,
    /// The data flow the step uses.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub flow_id: Option<Uuid>,
}

/// Threats of one step.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StepMisuse {
    /// Position in the use case.
    pub index: usize,
    /// Threats that target the step's component or flow.
    pub threat_ids: Vec<Uuid>,
}

/// Misuse view of a use case.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Misuse {
    /// Per step.
    pub steps: Vec<StepMisuse>,
    /// Distinct flows the steps use.
    pub flow_ids: Vec<Uuid>,
    /// Distinct threats on any step.
    pub threat_ids: Vec<Uuid>,
}

/// Reads the threats on the elements of the steps. Dismissed threats do not count.
pub fn misuse(steps: &[Step], threats: &[Threat]) -> Misuse {
    use super::ThreatStatus;
    let live: Vec<&Threat> = threats
        .iter()
        .filter(|t| t.fields.status != ThreatStatus::Dismissed)
        .collect();
    let on = |kind: TargetKind, id: Uuid| -> Vec<Uuid> {
        live.iter()
            .filter(|t| {
                t.fields
                    .targets
                    .iter()
                    .any(|x| x.kind == kind && x.id == id)
            })
            .map(|t| t.audit.id)
            .collect()
    };
    let mut flows = Vec::new();
    let mut all = Vec::new();
    let mut seen = HashSet::new();
    let per = steps
        .iter()
        .enumerate()
        .map(|(index, s)| {
            let mut ids = Vec::new();
            if let Some(c) = s.component_id {
                ids.extend(on(TargetKind::Component, c));
            }
            if let Some(f) = s.flow_id {
                ids.extend(on(TargetKind::Flow, f));
                if !flows.contains(&f) {
                    flows.push(f);
                }
            }
            ids.sort();
            ids.dedup();
            for t in &ids {
                if seen.insert(*t) {
                    all.push(*t);
                }
            }
            StepMisuse {
                index,
                threat_ids: ids,
            }
        })
        .collect();
    Misuse {
        steps: per,
        flow_ids: flows,
        threat_ids: all,
    }
}

/// Splits a feature's scenario description into steps, one per non-empty line.
pub fn steps_of_scenario(text: &str) -> Vec<Step> {
    text.lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .take(MAX_STEPS)
        .map(|l| Step {
            text: l.chars().take(500).collect(),
            component_id: None,
            flow_id: None,
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_scenario_becomes_one_step_per_line() {
        let s = steps_of_scenario("Given a user\n\n  When they log in \nThen they see home");
        assert_eq!(s.len(), 3);
        assert_eq!(s[1].text, "When they log in");
    }

    #[test]
    fn steps_without_threats_read_empty() {
        let step = Step {
            text: "x".into(),
            component_id: Some(Uuid::new_v4()),
            flow_id: None,
        };
        let m = misuse(&[step], &[]);
        assert!(m.steps[0].threat_ids.is_empty() && m.threat_ids.is_empty());
    }
}
