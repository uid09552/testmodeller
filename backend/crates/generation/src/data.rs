//! Test data for generated test cases: boundary values and pairwise combinations of the
//! partitions of a model's variables (ADR 0026). Pure and deterministic.

use std::collections::{BTreeMap, HashSet};

use serde_json::Value as Json;
use tm_domain::graph::{Variable, VariableType};

use super::SplitMix64;

/// One combination of parameter values: variable name to value.
pub type Row = BTreeMap<String, Json>;

/// The variables' initial environment with a row's values applied; `None` when a value does
/// not fit its variable's type.
pub fn env_with_row(vars: &[Variable], row: &Row) -> Option<tm_domain::expr::Env> {
    use tm_domain::expr::Value;
    let mut env = tm_domain::expr::initial_env(vars);
    for (name, json) in row {
        let var = vars.iter().find(|v| &v.name == name)?;
        let value = match (var.var_type, json) {
            (VariableType::Integer, Json::Number(n)) => Value::Int(n.as_i64()?),
            (VariableType::String, Json::String(s)) => Value::Str(s.clone()),
            (VariableType::Boolean, Json::Bool(b)) => Value::Bool(*b),
            _ => return None,
        };
        env.insert(name.clone(), value);
    }
    Some(env)
}

/// A row as text, for names and preconditions: `age = 18, role = "admin"`.
pub fn describe(row: &Row) -> String {
    row.iter()
        .map(|(k, v)| format!("{k} = {v}"))
        .collect::<Vec<_>>()
        .join(", ")
}

/// A candidate value of a parameter and whether it is valid input.
#[derive(Debug, Clone, PartialEq)]
struct Candidate {
    value: Json,
    valid: bool,
}

/// The variables that are test parameters, in model order.
fn parameters(vars: &[Variable]) -> Vec<&Variable> {
    vars.iter().filter(|v| !v.partitions.is_empty()).collect()
}

/// A value of the first valid partition, which the other parameters keep while one varies.
fn representative(v: &Variable) -> Json {
    let first = v
        .partitions
        .iter()
        .find(|p| p.valid)
        .or(v.partitions.first());
    match (v.var_type, first) {
        (VariableType::Integer, Some(p)) => Json::from(p.min.unwrap_or(0)),
        (_, Some(p)) if !p.values.is_empty() => p.values[0].clone(),
        _ => v.initial.clone().unwrap_or(Json::Null),
    }
}

fn in_valid_range(v: &Variable, x: i64) -> bool {
    v.partitions
        .iter()
        .any(|p| p.valid && p.min.is_some_and(|lo| lo <= x) && p.max.is_some_and(|hi| x <= hi))
}

/// Boundary candidates of one parameter: for integers each range's ends and the values just
/// outside them; for strings and booleans the listed values (and the empty string).
fn boundary_candidates(v: &Variable) -> Vec<Candidate> {
    let mut out: Vec<Candidate> = Vec::new();
    let mut push = |c: Candidate| {
        if !out.iter().any(|o| o.value == c.value) {
            out.push(c);
        }
    };
    match v.var_type {
        VariableType::Integer => {
            for p in &v.partitions {
                let (Some(lo), Some(hi)) = (p.min, p.max) else {
                    continue;
                };
                let mut vals = vec![lo, hi];
                vals.extend(lo.checked_sub(1));
                vals.extend(hi.checked_add(1));
                for x in vals {
                    push(Candidate {
                        value: Json::from(x),
                        valid: in_valid_range(v, x),
                    });
                }
            }
        }
        VariableType::String => {
            for p in &v.partitions {
                for x in &p.values {
                    push(Candidate {
                        value: x.clone(),
                        valid: p.valid,
                    });
                }
            }
            push(Candidate {
                value: Json::from(""),
                valid: false,
            });
        }
        VariableType::Boolean => {
            for p in &v.partitions {
                for x in &p.values {
                    push(Candidate {
                        value: x.clone(),
                        valid: p.valid,
                    });
                }
            }
        }
    }
    out
}

/// The baseline row: every parameter at its representative value.
fn baseline(params: &[&Variable]) -> Row {
    params
        .iter()
        .map(|v| (v.name.clone(), representative(v)))
        .collect()
}

fn push_unique(rows: &mut Vec<Row>, row: Row) {
    if !rows.contains(&row) {
        rows.push(row);
    }
}

/// Boundary-value rows: the baseline, then one row per boundary candidate of one parameter with
/// the others at their representatives. Linear in the number of candidates.
pub fn boundary_rows(vars: &[Variable]) -> Vec<Row> {
    let params = parameters(vars);
    if params.is_empty() {
        return Vec::new();
    }
    let base = baseline(&params);
    let mut rows = vec![base.clone()];
    for v in &params {
        for c in boundary_candidates(v) {
            let mut row = base.clone();
            row.insert(v.name.clone(), c.value);
            push_unique(&mut rows, row);
        }
    }
    rows
}

/// Valid values of one parameter for combining: the ends of each valid integer range, or the
/// values of each valid class.
fn valid_values(v: &Variable) -> Vec<Json> {
    let mut out: Vec<Json> = Vec::new();
    for p in v.partitions.iter().filter(|p| p.valid) {
        let vals: Vec<Json> = match v.var_type {
            VariableType::Integer => [p.min, p.max]
                .into_iter()
                .flatten()
                .map(Json::from)
                .collect(),
            _ => p.values.clone(),
        };
        for x in vals {
            if !out.contains(&x) {
                out.push(x);
            }
        }
    }
    if out.is_empty() {
        out.push(representative(v));
    }
    out
}

/// Pairwise rows: a greedy covering array over the valid values (every pair of values of two
/// parameters appears in some row), then one single-fault row per invalid candidate. The seed
/// breaks ties, so the same model and seed give the same rows.
pub fn pairwise_rows(vars: &[Variable], seed: u64) -> Vec<Row> {
    let params = parameters(vars);
    if params.is_empty() {
        return Vec::new();
    }
    let values: Vec<Vec<Json>> = params.iter().map(|v| valid_values(v)).collect();
    let n = params.len();
    let mut rng = SplitMix64(seed ^ 0xA076_1D64_78BD_642F);
    let mut rows: Vec<Row> = Vec::new();

    if n == 1 {
        for x in &values[0] {
            push_unique(&mut rows, Row::from([(params[0].name.clone(), x.clone())]));
        }
    } else {
        let mut uncovered: Vec<(usize, usize, usize, usize)> = Vec::new();
        for i in 0..n {
            for j in i + 1..n {
                for a in 0..values[i].len() {
                    for b in 0..values[j].len() {
                        uncovered.push((i, j, a, b));
                    }
                }
            }
        }
        let mut open: HashSet<(usize, usize, usize, usize)> = uncovered.iter().copied().collect();
        for first in uncovered {
            if !open.contains(&first) {
                continue;
            }
            let (i, j, a, b) = first;
            let mut pick: Vec<Option<usize>> = vec![None; n];
            pick[i] = Some(a);
            pick[j] = Some(b);
            let mut order: Vec<usize> = (0..n).filter(|k| *k != i && *k != j).collect();
            rng.shuffle(&mut order);
            for k in order {
                let gain = |v: usize| {
                    (0..n)
                        .filter_map(|m| pick[m].map(|pv| (m, pv)))
                        .filter(|&(m, pv)| {
                            let key = if m < k { (m, k, pv, v) } else { (k, m, v, pv) };
                            open.contains(&key)
                        })
                        .count()
                };
                let best = (0..values[k].len()).map(gain).max().unwrap_or(0);
                let ties: Vec<usize> = (0..values[k].len()).filter(|&v| gain(v) == best).collect();
                pick[k] = Some(ties[(rng.next() % ties.len() as u64) as usize]);
            }
            for x in 0..n {
                for y in x + 1..n {
                    open.remove(&(x, y, pick[x].unwrap_or(0), pick[y].unwrap_or(0)));
                }
            }
            let row: Row = params
                .iter()
                .enumerate()
                .map(|(k, v)| (v.name.clone(), values[k][pick[k].unwrap_or(0)].clone()))
                .collect();
            push_unique(&mut rows, row);
        }
    }

    // Invalid values are tried one at a time, so one rejection is not hidden by another.
    let base = baseline(&params);
    for v in &params {
        for c in boundary_candidates(v).into_iter().filter(|c| !c.valid) {
            let mut row = base.clone();
            row.insert(v.name.clone(), c.value);
            push_unique(&mut rows, row);
        }
    }
    rows
}

#[cfg(test)]
mod tests {
    use super::*;
    use tm_domain::graph::Partition;

    fn int(name: &str, parts: &[(bool, i64, i64)]) -> Variable {
        Variable {
            name: name.into(),
            var_type: VariableType::Integer,
            initial: None,
            partitions: parts
                .iter()
                .enumerate()
                .map(|(i, (valid, lo, hi))| Partition {
                    name: format!("p{i}"),
                    valid: *valid,
                    min: Some(*lo),
                    max: Some(*hi),
                    values: vec![],
                })
                .collect(),
        }
    }

    fn text(name: &str, parts: &[(bool, &[&str])]) -> Variable {
        Variable {
            name: name.into(),
            var_type: VariableType::String,
            initial: None,
            partitions: parts
                .iter()
                .enumerate()
                .map(|(i, (valid, vals))| Partition {
                    name: format!("p{i}"),
                    valid: *valid,
                    min: None,
                    max: None,
                    values: vals.iter().map(|v| Json::from(*v)).collect(),
                })
                .collect(),
        }
    }

    #[test]
    fn integer_boundaries_are_the_ends_and_the_values_just_outside() {
        let age = int("age", &[(false, 0, 17), (true, 18, 65)]);
        let rows = boundary_rows(&[age]);
        let ages: Vec<i64> = rows.iter().map(|r| r["age"].as_i64().unwrap()).collect();
        // Baseline 18 (first valid partition's min), then the candidates in order.
        assert_eq!(ages[0], 18);
        for x in [-1, 0, 17, 18, 65, 66] {
            assert!(ages.contains(&x), "{x} in {ages:?}");
        }
        // No duplicates.
        let mut unique = ages.clone();
        unique.dedup();
        assert_eq!(unique.len(), ages.len());
    }

    #[test]
    fn one_parameter_varies_at_a_time() {
        let rows = boundary_rows(&[
            int("age", &[(true, 18, 65)]),
            text("role", &[(true, &["admin", "user"]), (false, &["root"])]),
        ]);
        let base = &rows[0];
        for r in &rows[1..] {
            let differing = r.iter().filter(|(k, v)| base[*k] != **v).count();
            assert_eq!(differing, 1, "{r:?}");
        }
        assert!(rows.iter().any(|r| r["role"] == "root"));
        assert!(rows.iter().any(|r| r["role"] == ""));
    }

    #[test]
    fn pairwise_covers_every_pair_of_valid_values_with_fewer_rows_than_all_combinations() {
        let vars = [
            text("a", &[(true, &["a1", "a2", "a3"])]),
            text("b", &[(true, &["b1", "b2", "b3"])]),
            text("c", &[(true, &["c1", "c2", "c3"])]),
            text("d", &[(true, &["d1", "d2", "d3"])]),
        ];
        let rows = pairwise_rows(&vars, 7);
        assert!(rows.len() < 81, "{}", rows.len());
        for (i, x) in vars.iter().enumerate() {
            for y in &vars[i + 1..] {
                for vx in &x.partitions[0].values {
                    for vy in &y.partitions[0].values {
                        assert!(
                            rows.iter().any(|r| r[&x.name] == *vx && r[&y.name] == *vy),
                            "{vx} {vy}"
                        );
                    }
                }
            }
        }
        // Deterministic for model and seed.
        assert_eq!(rows, pairwise_rows(&vars, 7));
    }

    #[test]
    fn pairwise_adds_one_row_per_invalid_value_and_handles_one_parameter() {
        let rows = pairwise_rows(
            &[text(
                "role",
                &[(true, &["admin", "user"]), (false, &["root"])],
            )],
            1,
        );
        assert!(rows.iter().any(|r| r["role"] == "admin"));
        assert!(rows.iter().any(|r| r["role"] == "user"));
        assert!(rows.iter().any(|r| r["role"] == "root"));
        assert!(pairwise_rows(&[], 1).is_empty());
    }
}
