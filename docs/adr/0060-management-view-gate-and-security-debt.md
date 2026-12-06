---
title: Management view, pipeline gate and security debt
type: adr
status: accepted
date: 2026-12-06
tags: [threat-model, dashboard, ci]
related: [0058-templates-and-linked-threat-models.md, ../specification/09-threat-modeling.md]
---

# ADR 0060: Management view, pipeline gate and security debt

## Context

Issue #108. Managers need counts and trends, a pipeline needs a pass or fail, and time-boxed risk acceptance needs a name.

## Decision

- Three read-only calls under `/threat-models/{id}` (tenant guard): `management`, `gate`, `security-debt`. All are computed on read; ratings
  and statuses never change.
- **Gate**: `pass` is false while a threat is *open* (a lapsed acceptance counts as open) at or above `level` by its **current** rating.
  Open threats without a current rating are not judged but are returned as `unassessed`, so a pipeline can decide. The call is always
  `200`; the pipeline reads `pass`. A threat with a valid acceptance does not block.
- **Security debt** is the existing time-boxed acceptance: an accepted threat has a required `acceptanceExpires` date, its rationale and who
  accepted it. No new field was added; the call lists them as `active`, `expiring` (30 days) or `expired` (the threat is open again).
- **Management view**: open threats by level, the five highest open risks, the trend over the last 12 baselines plus now, and the
  debt totals. The engineer's tabs are unchanged.

## Out of scope

Pushing results to a CI system and role-specific saved dashboards; the API is the interface.
