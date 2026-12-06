---
title: Rules, AI assistant and MCP tools follow the method
type: adr
status: accepted
date: 2026-12-06
tags: [threat-model, stride, ai, mcp]
related: [0049-stride-method-and-matrix.md, 0045-mcp-tools-for-tra-and-dr.md, ../specification/09-threat-modeling.md, ../specification/07-ai-integration.md]
---

# ADR 0051: Rules, AI assistant and MCP tools follow the method

## Context

Issue #98. The rules, the threat model assistant and the MCP tools assumed the risk analysis.

## Decision

- **Ruleset version 2** adds `EOP-PUBLIC-PROCESS` (elevation of privilege on an internet-facing process) and
  `REPUD-EXTERNAL` (repudiation by an external party that is the source of a flow). The ids and keys of version 1 never
  change, and a key that was used is never suggested again. The version recorded in an explanation is the ruleset version of the
  moment, so an old threat keeps `ruleVersion` 1. Candidates fill matrix cells as `candidate`; nothing else changes in a STRIDE
  review.
- **The assistant** has a STRIDE variant of the `tm-threats` prompt (`tm-threats-stride.v1.md`), chosen when the threat
  model's method is `stride`. It states the STRIDE-per-element table, asks for threats for cells no threat covers, and
  forbids ratings. The payload and validation are unchanged, so the proposals stay unaccepted until a person approves them.
- **MCP:** `tm_tra_get_stride_matrix` (read) returns the method and the matrix; `tm_tra_set_stride_cell_not_applicable`
  (write, Editor) records a decision with a reason or, with `remove`, takes one back. The tools call the REST routes as the
  key's tenant, so the tenant and parent checks of ADR 0049 apply; `tm_tra_summary` and `tm_get_threat_model` already
  carry `method` in the threat model.

## Consequences

Two more MCP tools (39 in all). Version 2 can produce candidates for existing models on the next suggest run, as every new
rule does.
