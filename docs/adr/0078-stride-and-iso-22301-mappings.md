---
title: STRIDE mapping of catalogue items and ISO 22301 in the DR compliance check
type: adr
status: accepted
date: 2026-12-12
tags: [threat-model, requirements, disaster-recovery, compliance]
related: [0052-requirement-catalogues.md, 0032-disaster-recovery-module.md]
---

# ADR 0078: STRIDE mapping of catalogue items and ISO 22301 in the DR compliance check

## Context

Issue #158 asked for starter sets beyond ASVS and PCI DSS (done in the starter sets), a mapping of STRIDE threats to
them and ISO 22301 for disaster recovery.

## Decision

- **STRIDE:** a fixed table in the domain (`requirements::stride_categories(standard, reference)`) says which STRIDE
  categories an item of a starter set speaks to (for example ASVS V7 logging: repudiation). The mapping rows
  (`GET /threat-models/{id}/requirements`) carry them as `strideCategories`; the Requirements tab shows them in words. It is a
  reading aid, not a rule: it does not link threats, close a gap or change a status, and own catalogues have none.
- **ISO 22301:** seven clauses (8.2.2, 8.2.3, 8.3, 8.4, 8.5, 9.1, 10.2) are added to the computed compliance check of a
  plan, so `GET /projects/{id}/dr/compliance` returns 21 entries. The statuses come from the data the plan already holds, nothing new is
  stored, and the text is a summary: check the standard before claiming compliance.

## Consequences

The response shape did not change except for the new optional-looking field `strideCategories` (always present, may be
empty) and more entries. A client that assumed 14 entries must not.
