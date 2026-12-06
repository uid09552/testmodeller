---
title: STRIDE walkthrough per data flow and hand-set priority
type: adr
status: accepted
date: 2026-12-06
tags: [threat-model, stride, api]
related: [0049-stride-method-and-matrix.md, 0047-server-side-threat-table.md, ../specification/09-threat-modeling.md, ../specification/openapi.yaml]
---

# ADR 0050: STRIDE walkthrough per data flow and hand-set priority

## Context

Issues #96 and #97, building on ADR 0049. A STRIDE review needs a guided way to go through the data flows (the
interactions that cross trust boundaries find threats that per-element review misses), and a lightweight way to say what
matters first without likelihood times impact.

## Decision

- **Walkthrough.** `GET /threat-models/{id}/stride-walkthrough` lists the data flows, boundary-crossing flows first, each with
  source, target, protocol, authentication, encryption, assets, crossing direction and one step per category that the
  STRIDE-per-element table applies to a flow (tampering, information disclosure, denial of service). It is computed on every
  read from the matrix; nothing about progress is stored apart from the decisions below.
- **Why three steps, not six.** The issue sketched six categories per flow. Spoofing, repudiation and elevation of privilege
  belong to the source and target elements, which the matrix already asks about; asking them again on the flow would duplicate
  the cells. The walkthrough therefore asks what the standard applies to a flow, and the matrix shows the rest.
- **Considered, no threat.** A new decision next to "not applicable" (same table `tm_stride_na`, column `outcome`): the
  analyst looked at the cell and found no threat. A note is optional, a "not applicable" still needs a reason. A cell is
  *reviewed* when it has a threat that is not a candidate, or either decision; the matrix shows `considered` as its own state
  and counts it.
- **Prompt questions** are in the spec (09, "STRIDE walkthrough") and in `tm_domain::threat::stride::question`, with
  `QUESTIONS_VERSION` raised when a question changes. The server sends the question, so the UI cannot drift.
- **Priority.** `threats.priority` is `high`, `medium`, `low` or null, set by hand. It is a filter, a sort key and a group of
  the server-side threat table (ADR 0047), and an editor field in STRIDE mode. It exists in both methods on the API, but only
  a STRIDE review shows and asks for it.
- **Mitigation decision** reuses the lifecycle: *mitigate* is linked controls or the existing-mitigations line (status
  mitigated), *not a threat* is dismissed with a reason, *accept* is accepted with rationale and approver.
- **Flags.** In a STRIDE review `unsupported-reduction` and `unsupported-residual` are not raised and the residual facts are
  empty; `no-control`, `overdue` and `failing-test` stay. A TRA model is unchanged.

## Consequences

- Two read/write endpoint pairs and one new field; the contract was approved by the user.
- Not in this change: rules, AI and MCP that follow the method (#98).
