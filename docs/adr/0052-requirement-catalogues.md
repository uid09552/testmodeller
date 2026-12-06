---
title: Requirement catalogues and benchmarks mapped to a threat model
type: adr
status: accepted
date: 2026-12-06
tags: [threat-model, requirements, compliance, benchmark]
related: [0005-jwt-auth-and-tenancy.md, 0051-stride-rules-ai-and-mcp.md, ../specification/09-threat-modeling.md]
---

# ADR 0052: Requirement catalogues and benchmarks mapped to a threat model

## Context

Issues #100 and #101. Teams must show that a threat model meets a standard (OWASP ASVS, PCI DSS) or a hardening
benchmark (CIS), and which items still lack a control.

## Decision

- **One tenant-level catalogue** (`requirement_catalogs`, `requirement_items`) holds either kind: `requirements` or
  `benchmark`. An item has a reference, a text, an optional level (1 or 2) and the component types it applies to. A
  catalogue comes from a built-in starter set (short summaries of ASVS chapters and the PCI DSS principal requirements, not
  the official text) or from CSV (`ref,text,level,componentTypes`); importing into an existing catalogue adds items and
  updates those with a known reference. At most 5,000 items per catalogue.
- **Mapping per threat model** (`tm_requirement_map`): a status (compliant, non-compliant, open, recommended,
  unable-to-test), a note, and links to threats and controls of that threat model. Rows exist only when someone sets
  them; reads fill in `open`.
- **A gap is an item without a verified control.** A status never closes a gap; only a linked control whose status is
  `verified` does. This keeps "compliant" a claim and the control with its evidence the proof.
- **Report** `GET /threat-models/{id}/requirements/report` counts per catalogue the items, those covered, per status, and
  lists the gaps. MCP reads it with `tm_tra_get_requirements`.
- **Restricted data raises the rules:** data classified *restricted* counts as high confidentiality for the rule
  thresholds, like *confidential*; the rule's facts say so.
- **Tenancy:** catalogues belong to the tenant (the tenant guard knows `requirement-catalogs`). The item in the mapping
  path and the threat and control ids in the body are checked against the caller's tenant and the threat model by the
  storage layer; anything else is `404`.

## Consequences

Starter sets are planning aids; the guide says to check the official publication. A benchmark is read per component type in
the UI by grouping on `componentTypes`.
