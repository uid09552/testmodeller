---
title: Architecture tasks from versioned rules, and a type palette
type: adr
status: accepted
date: 2026-12-06
tags: [threat-model, architecture, tasks]
related: [0054-control-patterns.md, ../specification/09-threat-modeling.md]
---

# ADR 0055: Architecture tasks from versioned rules, and a type palette

## Context

Issue #104. While drawing, an analyst should be told what is still missing for a component of a given type (a backup for
a database, an identity provider for an internet-facing app), as a task list that ticks itself off.

## Decision

- **Rules in code** (`domain::threat::tasks`, `TASK_RULESET_VERSION` 1), like the STRIDE rules: each has a stable id, a
  title, a hint, the component types it applies to and a check that the architecture satisfies it. Ten rules cover data
  stores, APIs, internet-facing entry points, secrets, audit and criticality. A rule id is never reused for another meaning;
  a change of meaning is a new id. No data from outside the repository is used.
- **Tasks are computed on read** per component and rule: `open`, `done` (the architecture satisfies the rule, nobody
  ticks it) or `dismissed`. Only dismissals are stored (`tm_arch_task_dismissals`, a reason is required), keyed by rule and
  component, and a dismissal wins over `done`. Deleting a component removes its dismissals.
- **Palette:** `GET /component-types?q=` lists the 31 component types with layer and well-known product names (for
  example Amazon S3 for object storage) and searches over all of them. The tab adds a component of the chosen type with a
  free name.
- **Tenancy:** under `/threat-models/{id}` (guard); the component in the path must belong to the threat model (`404`),
  an unknown rule is `404`.

## Consequences

Tasks follow the data, so there is no migration when a rule changes, and a dismissal stays tied to the rule id.
