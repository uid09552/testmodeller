---
title: Use cases and the misuse view
type: adr
status: accepted
date: 2026-12-06
tags: [threat-model, use-cases]
related: [0049-stride-method-and-matrix.md, 0052-requirement-catalogues.md, ../specification/09-threat-modeling.md]
---

# ADR 0053: Use cases and the misuse view

## Context

Issue #102. Threat modelling starts from how people use a system; the architecture alone does not say which flows
matter to an actor.

## Decision

- A **use case** belongs to a threat model: a name, an actor, 1 to 50 **steps** and the assets it uses. A step has a text
  and may name one component and one data flow of the same threat model. Steps are stored as JSON on the use case
  (`tm_use_cases.steps`); they are never referenced by other tables.
- The **misuse view** (`GET …/use-cases/{id}/misuse`) is computed on every read: the distinct flows the steps use, per step
  the threats that target its component or flow (dismissed threats do not count), and `unreviewed`, the steps that name an
  element with no threat. It adds no data.
- The analyst adds a threat for a step in the existing threat editor, opened with the step's element as target. The
  use case does not own threats.
- **Derive** (`POST …/use-cases/derive`) returns drafts from the scenario descriptions of the project's features (one
  step per line, 200 features at most, names already in use skipped). It saves nothing (AGENTS.md rule 8): the person reviews
  a draft and creates it.
- **Tenancy:** everything is under `/threat-models/{id}`, which the tenant guard checks. Component, flow and asset ids in a
  body are checked by storage against that threat model and are `404` otherwise; cross-threat-model tests cover them.

## Consequences

Deleting a component or flow leaves dangling ids in the steps of a use case. The foreign keys are not enforced in JSON, so
the misuse view treats an unknown element as one with no threats.
