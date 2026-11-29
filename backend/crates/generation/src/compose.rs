//! Composition of the models of a feature through shared states (ADR 0030).
//!
//! States of different models with the same `shared_state` key are one *junction*. The models
//! linked to the primary one (directly, or through other models) are merged into a single
//! graph and the existing generator runs on it, so every criterion works unchanged.

use std::collections::{HashMap, HashSet};

use tm_domain::graph::{ModelGraph, State, Transition, Variable};
use uuid::Uuid;

/// Why models cannot be composed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ComposeError {
    /// Two models declare the same variable with another type or initial value.
    VariableConflict(String),
}

impl std::fmt::Display for ComposeError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::VariableConflict(name) => write!(
                f,
                "the variable '{name}' is declared with a different type or initial value in two composed models"
            ),
        }
    }
}

/// The merged graph and where each element came from.
#[derive(Debug, Clone)]
pub struct Composed {
    /// The merged model: every state and transition of the composed models, junctions as one.
    pub graph: ModelGraph,
    /// The model each state (the representative, for a junction) and transition belongs to.
    pub owner: HashMap<Uuid, Uuid>,
    /// Models that were merged, the primary first, in the order they were found.
    pub models: Vec<Uuid>,
}

/// A model of the feature with its graph.
pub struct Part<'a> {
    pub id: Uuid,
    pub graph: &'a ModelGraph,
}

fn keys(g: &ModelGraph) -> HashSet<&str> {
    g.states
        .iter()
        .filter_map(|s| s.shared_state.as_deref())
        .collect()
}

/// Merges `primary` with every model of `parts` that is linked to it through shared states.
///
/// A junction state is the one of the model found first (the primary's, when it has the key).
/// Transitions of the other models are rewritten to it. The initial state is the primary's.
/// Variables are shared by name; a name declared differently twice is an error.
pub fn compose(primary: &Part<'_>, parts: &[Part<'_>]) -> Result<Composed, ComposeError> {
    // Models reachable from the primary through shared keys, in discovery order.
    let mut included: Vec<&Part<'_>> = vec![primary];
    let mut known: HashSet<&str> = keys(primary.graph);
    let mut grew = true;
    while grew {
        grew = false;
        for p in parts {
            if included.iter().any(|i| i.id == p.id) {
                continue;
            }
            if keys(p.graph).iter().any(|k| known.contains(k)) {
                known.extend(keys(p.graph));
                included.push(p);
                grew = true;
            }
        }
    }

    let mut states: Vec<State> = Vec::new();
    let mut transitions: Vec<Transition> = Vec::new();
    let mut variables: Vec<Variable> = Vec::new();
    let mut owner: HashMap<Uuid, Uuid> = HashMap::new();
    // Junction key to the id of its representative state.
    let mut junction: HashMap<String, Uuid> = HashMap::new();
    // State id of a merged-away state to its representative.
    let mut alias: HashMap<Uuid, Uuid> = HashMap::new();

    for part in &included {
        for v in &part.graph.variables {
            match variables.iter().find(|x| x.name == v.name) {
                Some(x) if x.var_type != v.var_type || x.initial != v.initial => {
                    return Err(ComposeError::VariableConflict(v.name.clone()));
                }
                Some(_) => {}
                None => variables.push(v.clone()),
            }
        }
        for s in &part.graph.states {
            match s.shared_state.as_deref().and_then(|k| junction.get(k)) {
                Some(rep) => {
                    alias.insert(s.id, *rep);
                }
                None => {
                    // A secondary model's own initial state is an ordinary state here: the
                    // composed walk starts at the primary's initial state only.
                    let mut copy = s.clone();
                    if part.id != primary.id && copy.kind == tm_domain::graph::StateKind::Initial {
                        copy.kind = tm_domain::graph::StateKind::Normal;
                    }
                    if let Some(k) = &s.shared_state {
                        junction.insert(k.clone(), s.id);
                    }
                    owner.insert(s.id, part.id);
                    states.push(copy);
                }
            }
        }
        for t in &part.graph.transitions {
            let mut copy = t.clone();
            copy.from = *alias.get(&t.from).unwrap_or(&t.from);
            copy.to = *alias.get(&t.to).unwrap_or(&t.to);
            owner.insert(t.id, part.id);
            transitions.push(copy);
        }
    }
    Ok(Composed {
        graph: ModelGraph {
            variables,
            states,
            transitions,
        },
        owner,
        models: included.iter().map(|p| p.id).collect(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use tm_domain::graph::{StateKind, VariableType};

    fn state(id: u128, name: &str, kind: StateKind, key: Option<&str>) -> State {
        State {
            id: Uuid::from_u128(id),
            name: name.into(),
            description: None,
            kind,
            position: None,
            requirements: vec![],
            shared_state: key.map(str::to_owned),
        }
    }

    fn tr(id: u128, from: u128, to: u128, event: &str) -> Transition {
        Transition {
            id: Uuid::from_u128(id),
            from: Uuid::from_u128(from),
            to: Uuid::from_u128(to),
            event: event.into(),
            guard: None,
            action: None,
            expected: None,
            weight: None,
            requirements: vec![],
        }
    }

    /// Login: Start -login-> Home[home]. Shop: Home[home] -buy-> Cart. Other: unrelated.
    fn models() -> (ModelGraph, ModelGraph, ModelGraph) {
        let login = ModelGraph {
            variables: vec![],
            states: vec![
                state(1, "Start", StateKind::Initial, None),
                state(2, "Home", StateKind::Normal, Some("home")),
            ],
            transitions: vec![tr(10, 1, 2, "login")],
        };
        let shop = ModelGraph {
            variables: vec![],
            states: vec![
                state(3, "Home (shop)", StateKind::Initial, Some("home")),
                state(4, "Cart", StateKind::Final, None),
            ],
            transitions: vec![tr(11, 3, 4, "buy")],
        };
        let other = ModelGraph {
            variables: vec![],
            states: vec![state(5, "X", StateKind::Initial, Some("elsewhere"))],
            transitions: vec![],
        };
        (login, shop, other)
    }

    #[test]
    fn linked_models_merge_at_the_junction_and_unlinked_ones_stay_out() {
        let (login, shop, other) = models();
        let (a, b, c) = (
            Uuid::from_u128(100),
            Uuid::from_u128(101),
            Uuid::from_u128(102),
        );
        let primary = Part {
            id: a,
            graph: &login,
        };
        let parts = [
            Part {
                id: b,
                graph: &shop,
            },
            Part {
                id: c,
                graph: &other,
            },
        ];
        let out = compose(&primary, &parts).unwrap();
        assert_eq!(out.models, [a, b]);
        // Home and Home (shop) are one state; Cart hangs off it.
        assert_eq!(out.graph.states.len(), 3);
        let buy = out
            .graph
            .transitions
            .iter()
            .find(|t| t.event == "buy")
            .unwrap();
        assert_eq!(
            buy.from,
            Uuid::from_u128(2),
            "rewritten to the representative"
        );
        // The walk starts at the primary's initial state only.
        assert_eq!(
            out.graph
                .states
                .iter()
                .filter(|s| s.kind == StateKind::Initial)
                .count(),
            1
        );
        assert_eq!(out.owner[&Uuid::from_u128(11)], b);
        assert_eq!(out.owner[&Uuid::from_u128(2)], a);
    }

    #[test]
    fn a_chain_of_links_is_followed_and_variables_must_agree() {
        let (login, shop, _) = models();
        let mut third = ModelGraph {
            variables: vec![],
            states: vec![
                state(6, "Cart (pay)", StateKind::Initial, Some("cart")),
                state(7, "Paid", StateKind::Final, None),
            ],
            transitions: vec![tr(12, 6, 7, "pay")],
        };
        let mut shop = shop;
        shop.states[1].shared_state = Some("cart".into());
        let ids = [
            Uuid::from_u128(100),
            Uuid::from_u128(101),
            Uuid::from_u128(103),
        ];
        let primary = Part {
            id: ids[0],
            graph: &login,
        };
        let parts = [
            Part {
                id: ids[1],
                graph: &shop,
            },
            Part {
                id: ids[2],
                graph: &third,
            },
        ];
        let out = compose(&primary, &parts).unwrap();
        assert_eq!(
            out.models.len(),
            3,
            "login - shop - pay are linked in a chain"
        );

        let var = |t, init: i64| Variable {
            name: "n".into(),
            var_type: t,
            initial: Some(serde_json::json!(init)),
            partitions: vec![],
        };
        let mut a = login.clone();
        a.variables = vec![var(VariableType::Integer, 0)];
        third.variables = vec![var(VariableType::Integer, 5)];
        shop.variables = vec![];
        let primary = Part {
            id: ids[0],
            graph: &a,
        };
        let parts = [
            Part {
                id: ids[1],
                graph: &shop,
            },
            Part {
                id: ids[2],
                graph: &third,
            },
        ];
        assert_eq!(
            compose(&primary, &parts).unwrap_err(),
            ComposeError::VariableConflict("n".into())
        );
    }
}
