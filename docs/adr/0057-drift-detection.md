---
title: Drift detection by comparing a source with the model
type: adr
status: accepted
date: 2026-12-06
tags: [threat-model, drift, import]
related: [0056-architecture-import.md, ../specification/09-threat-modeling.md]
---

# ADR 0057: Drift detection by comparing a source with the model

## Context

Issue #106. The environment changes without the security team knowing; the threat model must show where it no longer
matches.

## Decision

- `POST /threat-models/{id}/drift` reads a source with the import parsers (`tm7`, `json`, `csv`, same limits) and
  compares it with the model **by name** (flows by their two ends). Findings are `added` (in the source, not modelled),
  `removed` (modelled, not in the source) and `changed` (component type, internet exposure or zone; zone kind). A flow is
  `removed` only when both ends are known to the source.
- **A comparison changes nothing.** Added elements are created through the existing import accept call, which is the person's
  decision (rule 8); removed and changed ones stay findings, because deleting or editing modelled architecture is never
  automatic.
- The findings of the last comparison are stored per threat model (`tm_drift_findings`, one row, replaced each time) and
  read with `GET …/drift` (`404` before the first). The Architecture tasks tab lists them as "Unmodelled changes".
- Tenancy: under `/threat-models/{id}` (guard).

## Out of scope

A scheduled re-import and a source that is a live system (cloud inventory) stay open in #105 and #106.
