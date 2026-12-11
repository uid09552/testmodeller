---
title: Test generation
type: specification
status: draft
tags: [generation, coverage, mbt]
related: [02-domain-model.md, 03-requirements.md]
---

# Test generation

## Coverage criteria
| Id | Description |
| --- | --- |
| `state` | Every state visited |
| `transition` | Every transition taken |
| `transition-pair` | Every pair of consecutive transitions |
| `bounded-paths` | All paths up to length N |
| `prime-paths` | Every prime path: a maximal simple path of the state graph (no state repeats, except that a cycle may return to where it started) that is not part of a longer one |
| `reach-element` | The shortest path to one state or transition (`targetId`) |
| `requirement` | One shortest path per distinct requirement tag, to the nearest state or transition carrying it; tags that cannot be reached are skipped and reported, identical paths are kept once |
| `sneak-path` | For every non-final state and every event of the model that no transition leaving that state carries: the shortest path to the state, then that event, expecting it to be rejected. At most 1000 tests; unreachable states are skipped and reported |
| `random` | Seeded random walks from the initial state, each step chosen by transition weight; stops by test count or coverage |

### Prime paths
Prime paths are found on the state graph ignoring guards, at most 1 000 of them
(a note reports a cut-off). Each one becomes a path of its own: the shortest
path from the initial state to its first state, then the prime path itself,
then, if it does not end there, the shortest path to a final state or dead
end. A prime path whose guards cannot be satisfied in that order is skipped and
reported; no other route to it is searched. Prime paths are the usual way to
cover loops without enumerating every path.

### Reach element
`targetId` names a state or a transition of the model (`422` if it is neither).
Output is the shortest path that reaches it, followed by the shortest path to
an end, exactly as for the coverage criteria. An unreachable target is reported
as skipped.

### Random walks
Each walk starts at the initial state and takes, at every step, one of the
transitions whose guard holds, chosen with probability proportional to its
`weight` (default 1; weight 0 is never chosen). It ends at a final state, at a
state without an enabled transition, or after `maxPathLength` steps (default as
for the other criteria). Walks are repeated until a stop condition holds:
`stopAfterTests` walks, or `stopAtCoverage` percent of transitions covered,
whichever comes first; with neither, 10 walks. At most 1 000 walks are tried;
a walk identical to an earlier one is not counted twice. The same model, seed
and options always give the same walks. Random walks are not minimized:
every walk is a test case.

## Algorithm outline
1. Validate model; abort on errors.
2. Build directed graph.
3. Produce paths from initial state to final states (or to dead ends) covering the criterion, using a seeded traversal for tie-breaking.
4. Minimize: drop paths whose coverage is subsumed.
5. Convert each path to a TestCase with steps.

## Expressions
Guards/actions use a small expression language over model variables (booleans, integers, strings; `== != < > && || !`, assignment). Parsed in `domain`; infeasible paths (unsatisfiable guards) are skipped and reported.

## Output
Test cases plus a coverage report: covered/total per criterion, uncovered elements, skipped infeasible paths.

A saved generated test case is assigned to the start state (no step), and, for
every step `n`, to that step's transition and target state with `stepOrder = n`.
A transition the path takes more than once is assigned at each of its steps, so
the path can be rebuilt from the assignments.

## Data tables (FR-155, ADR 0076)
A test case can carry a **data table**: `columns` (letters, digits, `_`, `-`, unique ignoring case, at most 10) and `rows` (at
most 50, as many cells as columns, a cell at most 200 characters); `422` otherwise. Steps use `<column>` as placeholder.

- **Expansion** (`POST /test-cases/{id}/expand`) is deterministic: one test case per row in row order. The name is
  `<name> [column=value, …]`, every `<column>` (any case) in the steps' action and expected result is replaced by the cell
  (text that is not a column, or that a cell brings in, stays), tags, priority, status, assignments and threat links are
  copied, the copy has no table. The original stays. A row whose name exists in the feature is skipped.
- **Gherkin** export: a test case with a table is a `Scenario Outline` whose steps keep `<column>` and is followed by an
  `Examples:` table (`|` and `\` in a cell escaped); the `@tm-<id>` tag stays on the outline.
- **Playwright** export: the cases of the table run in a `for (const row of [...])` loop, one `test` per row titled
  `<name> [cell, …] @tm-<id>`, and each step text goes through a small `fill(text, row)` helper that replaces the placeholders.
- Model generation does not produce data tables; the table is added by hand on a test case.

## Stale tests
`GET /models/{modelId}/stale-tests` reports generated test cases of a model
whose path no longer fits the current model. It is derived on every call from
current data: nothing is stored, and nothing is changed, unassigned or deleted.

- Only test cases with `origin = generated` and `generatedFromModelId` equal to
  the model are checked. Manual and AI test cases (and the editor's per-state
  tests) have no path and are never reported.
- The path is rebuilt from the test case's transition assignments in this
  model, ordered by `stepOrder`, for steps `1..steps.length`. Test cases
  generated before every repeated transition was assigned may miss the
  assignment of a repeated step; such a step is filled with the one transition
  of the same test case that chains with its neighbours, if exactly one does.
- Reasons, with stable codes:
  - `STEP_UNASSIGNED`: a step has no transition, because it was deleted.
  - `STEPS_DISCONNECTED`: a step's transition no longer starts where the
    previous one ends (a transition was rewired).
  - `NOT_FROM_INITIAL`: the first step does not start at the initial state, or
    the model has no initial state.
  - `GUARD_UNSATISFIABLE`: replaying the path from the variables' initial
    values, a guard is false, or a guard or action cannot be evaluated.
- The guard check runs only on a complete, connected path. Because variables
  start at fixed initial values and actions are plain assignments, replaying
  the path decides satisfiability exactly: there is no search, no cap, and no
  "could not be proven" result.
- Limits: only the stored steps count, so a generated test case whose steps
  were edited by hand is checked against its edited step count; the check is
  one pass over the test case's assignments.

## Simulation
`POST /models/{modelId}/simulate` evaluates one step of the graph in the
request (the editor sends its current graph, unsaved edits included; nothing
is stored). It uses the generator's own step function, so a guard is enabled
in a simulation exactly when generation could take that transition:

- Without `stateId`: start at the initial state with `initial_env`.
- With `take`: from `stateId` and `env`, check the transition's guard, apply its
  action, and move to its target. A blocked transition is a 422.
- The response lists every outgoing transition of the resulting state as
  enabled or blocked, with the false guard or the evaluation error as the
  reason, and says whether the state is final.
- A graph without exactly one initial state, or with an invalid expression,
  is a 422 with the validation issues.

### Step data

When the model has variables, every generated step carries `data`: the values of all variables when the step starts, from replaying the path's actions on the initial values. A sneak-path step carries the values at the end of the path. A step whose action cannot be replayed, and every step of a model without variables, has no `data`. Staleness checks ignore it (ADR 0023).

### Test data (boundary values and pairwise)

`data` (`boundary` or `pairwise`, with `maxDataRows`, default 100) repeats each path of the chosen criterion once per *data row*: a value for every test parameter (variable with partitions). It works with any criterion and is deterministic for model, options and seed.

- **Boundary:** the *baseline row* sets every parameter to its representative (the first value of its first valid partition); then one row per boundary candidate of one parameter with the others at their representatives. Integer candidates are each partition's `min` and `max` and the values just outside them; string candidates are the listed values and the empty string; boolean candidates are the listed values.
- **Pairwise:** a greedy covering array over the valid values (the ends of each valid integer range, the listed values of each valid class) in which every pair of values of two parameters appears in some row, ties broken by the seed; then one single-fault row for each invalid candidate value, with the other parameters at their representatives.
- A row is applied as the variables' initial values. A path whose guards a row refuses is skipped and reported (`the path is not possible with age = 17`); the name of each test case ends with its row, its preconditions list the values, and `steps[].data` shows the values at each step.
- Limits: 20 parameters, 50 partitions per variable, 50 values per partition, `maxDataRows` up to 1000, and 1000 test cases per run (reported when reached). Asking for data when no variable has partitions is `422`.

### Composition (shared states)

`compose: true` on a model's generate request also walks the other models of the same feature that are linked to it through *shared state keys* (ADR 0030). States of different models with the same `sharedState` are one junction; models linked in a chain (A to B to C) are all included, unlinked ones are not.

- The models are merged into one graph: a junction is the state of the model found first (the requested model's, when it has the key) and the other models' transitions are rewritten to it. The walk starts at the requested model's initial state; the initial states of the other models become ordinary states. Every criterion, `data` and the seed work unchanged on the merged graph.
- Variables are shared by name; the same name with another type or initial value in two composed models is `422`.
- Coverage is over the merged graph. Saved test cases are generated from the requested model, tagged `composed`, and each element is assigned in the model it belongs to. The stale-test check skips composed test cases (they walk several models): regenerate to refresh them.
