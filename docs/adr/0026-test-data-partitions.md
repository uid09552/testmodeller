---
title: 0026. Test data from partitions, with boundary and pairwise generation
type: adr
status: accepted
date: 2026-11-28
tags: [generation, test-data, domain]
related: [0017-more-generation-strategies.md, 0023-step-data.md, ../specification/04-test-generation.md]
---

# 0026. Test data from partitions, with boundary and pairwise generation

## Context
Variables had one fixed starting value, so a generated test case showed one
data point (ADR 0023) and there was no way to say which values matter.
Model-based testing treats test data as part of the model: input domains split
into equivalence classes, boundary values and combinations.

## Decision
- A **parameter** is a variable with `partitions`: classes of its domain, valid
  or invalid. Integers use ranges, strings and booleans listed values. They are
  stored in the variable inside the existing `variables` jsonb, so there is no
  migration and models without partitions are unchanged. Validation reports
  `BAD_PARTITION` (name, type, `min > max`, overlapping ranges, size limits).
- `data` (`boundary`, `pairwise`) is an option beside the criterion: every path
  the criterion produces is repeated for each data row. The row sets the
  variables' initial values; the existing replay shows them in `steps[].data`
  (ADR 0023) and in the test case name and preconditions. Guards stay the model's
  business: a row a path's guards refuse is skipped and reported.
- Boundary: baseline row, then one candidate of one parameter at a time (ends
  and just-outside values of integer ranges, listed values and the empty string
  for strings). Pairwise: a deterministic greedy covering array over the valid
  values (seeded tie-breaks), plus single-fault rows for invalid values.
- Limits (20 parameters, 50 partitions and values, 1000 rows, 1000 test cases)
  keep a run bounded; hitting one is reported.

## Consequences
- Not part of this decision: a separate `testData` field on the test case (the
  first step's `data` already is the row), constraint solving between parameters,
  deriving boundaries from guard literals, and an AI proposal kind for
  partitions (still needs explicit acceptance, rule 8).
- Older importers drop `partitions`.
