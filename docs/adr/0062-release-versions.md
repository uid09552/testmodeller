---
title: Release versions on baselines and a change log
type: adr
status: accepted
date: 2026-12-06
tags: [threat-model, baselines, release]
related: [0060-management-view-gate-and-security-debt.md, ../specification/09-threat-modeling.md]
---

# ADR 0062: Release versions on baselines and a change log

## Context

Issue #110 asks to track what changed between releases instead of starting over. Baselines (immutable snapshots, comparison) already
cover most of it.

## Decision

- Baseline compare is kept as it is; a baseline gets an optional `releaseLabel`. The newest labelled baseline is "the last release".
- `GET …/release-summary` returns that baseline and its comparison with the live model; `GET …/changes?since=` lists the items created or
  updated since a time (default: the last release).
- **No author in the log.** The issue asked for "who changed which threat" from the audit trail. The threat model has no audit trail (only
  disaster recovery has one) and its items store no editor, only created and updated times. The log therefore says what changed and when;
  recording authors would need a new audit table and is a separate decision.
- Tenancy: under `/threat-models/{id}` (guard). Read only.
