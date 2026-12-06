---
title: STRIDE per element as an alternative method to TRA
type: adr
status: accepted
date: 2026-12-06
tags: [threat-model, stride, api]
related: [0011-threat-model-entities-and-security-tests.md, ../specification/09-threat-modeling.md, ../specification/openapi.yaml]
---

# ADR 0049: STRIDE per element as an alternative method

## Context

Issues #93 to #95 (from *Threat Modeling for Dummies*): teams that do not want likelihood and impact ratings still want
to know that every element was considered against STRIDE. The threat risk analysis (TRA) stays the default.

## Decision

- **A method per threat model**, `tra` (default) or `stride`, stored in `threat_models.method`. It changes what is shown,
  never what is stored: switching hides or shows ratings and the matrix and deletes nothing.
- **A STRIDE review hides risk views** (the Risks tab, the risk matrix and the risk counts of the overview) and the
  completeness findings `THREAT_NOT_RATED`, `THREAT_NO_TREATMENT` and `THREAT_NO_OWNER`.
- **The matrix is computed on every read** from the architecture and the threats (`tm_domain::threat::stride`), so it
  cannot drift. Applicability follows the STRIDE-per-element table: external entity S and R; process all six; data store
  T, R, I and D; data flow T, I and D. Components of class human user, external system or third-party SaaS are external
  entities, the data layer holds data stores, every other component is a process.
- **A cell** is `not-applicable` (a recorded decision), `open`, `mitigated`, `candidate` or `not-considered`. Open wins
  over candidate; dismissed threats do not count. Coverage counts applicable cells that are not `not-considered`.
- **Decisions** (`tm_stride_na`) are one per element and category, carry a required reason and who decided, and are
  checked to belong to the threat model of the path. The decision is a person's: no AI proposal makes it.

## Consequences

- One read endpoint and a decision endpoint pair; the contract is in `openapi.yaml` (approved by the user).
- Not in this change: STRIDE per interaction (#96), mitigation tracking without scoring (#97), rules, AI and MCP that
  follow the method (#98).
