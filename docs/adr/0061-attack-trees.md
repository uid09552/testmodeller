---
title: Attack trees on threats
type: adr
status: accepted
date: 2026-12-06
tags: [threat-model, attack-tree]
related: [0060-management-view-gate-and-security-debt.md, ../specification/09-threat-modeling.md]
---

# ADR 0061: Attack trees on threats

## Context

Issue #109. Threats are flat records; an attacker thinks in goals and the steps that reach them.

## Decision

- A threat gets an optional `parentId` (its goal, a threat of the same model) and `childOperator` (`and` or `or`, default `or`). No new
  entity: a goal is a threat. Storage checks the parent is in this threat model and that no cycle is made (`422`); a self-parent is also
  refused by the database. Deleting a goal clears the `parentId` of its steps (`ON DELETE SET NULL`).
- `GET …/attack-trees` returns each goal that has steps as a tree. The **roll-up** of the likelihood (highest step for `or`, lowest for
  `and`, dismissed steps ignored, `partial` when some steps are unrated) is **display only**: no rating, status or flag changes because of
  it (ratings never change automatically).
- Tenancy: under `/threat-models/{id}`; a `parentId` in the body is checked against the same threat model by storage, so a threat of another model
  or tenant is refused.
- Scope is the data model and a read-only tree view; the diagram does not draw attack trees.
