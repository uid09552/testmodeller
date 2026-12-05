//! Domain entities, validation and expression language. No I/O. See docs/specification/02-domain-model.md.

pub mod dr;
pub mod dr_plan;
pub mod entities;
pub mod expr;
pub mod graph;
pub mod layout;
pub mod links;
pub mod model_diff;
pub mod tags;
pub mod threat;
pub mod validation;

pub use entities::*;
pub use graph::{
    ModelGraph, Position, State, StateKind, Transition, Variable, VariablePartitions, VariableType,
};
pub use validation::{validate, Severity, ValidationIssue};
