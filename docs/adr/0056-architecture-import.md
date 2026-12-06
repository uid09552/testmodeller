---
title: Architecture import with a preview
type: adr
status: accepted
date: 2026-12-06
tags: [threat-model, import]
related: [0055-architecture-tasks.md, ../specification/09-threat-modeling.md]
---

# ADR 0056: Architecture import with a preview

## Context

Issue #105, stage 1. Architectures already exist in Microsoft Threat Modeling Tool files and in lists kept elsewhere.
Typing them in again is the main cost of starting a threat model. Imported data is still a proposal, not accepted
data (AGENTS.md rule 8).

## Decision

- **Two calls.** `POST …/imports/preview` reads a source (`tm7`, `json`, `csv`, at most 2 MiB) and returns a proposal of
  zones, components and flows by name plus warnings; it writes nothing. `POST …/imports/accept` takes the proposal the
  person kept (they may leave components out), validates it again and creates it in one transaction.
- **The client is not trusted.** Accept re-validates names, drops duplicates and flows to unknown components, caps the size
  (200 zones, 500 components, 1000 flows) and creates by name with the same code as an accepted AI architecture proposal. A name
  that is taken is `409` and nothing is created. Imported elements are marked as manual, not AI.
- **Preview leaves out what exists:** components and zones whose names exist are removed with a warning; flows to
  existing components stay.
- **tm7 reading is tolerant:** stencils map by `GenericTypeId` (external interactor, process, data store, data flow,
  trust boundary); a component takes the smallest boundary that contains its centre; unknown stencils become external
  systems with a warning; zones get kind *other* and trust 2 and the warning asks for a review. XML with a DOCTYPE is
  refused, nesting and node counts are capped, so there is no entity expansion.
- **CSV** has one row per element (`kind`, `name`, `type`, `zone`, `source`, `target`, `label`, `protocol`,
  `internetFacing`, `trust`); a mistake names its line.
- **Tenancy:** under `/threat-models/{id}` (guard); everything else is by name inside that threat model.

## Out of scope

Terraform, CloudFormation and Bicep (stage 2) and cloud inventory (stage 3, needs a credentials review) stay in #105.
