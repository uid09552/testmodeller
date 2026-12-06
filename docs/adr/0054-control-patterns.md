---
title: Control patterns suggest, a person links
type: adr
status: accepted
date: 2026-12-06
tags: [threat-model, controls, patterns]
related: [0052-requirement-catalogues.md, ../specification/09-threat-modeling.md]
---

# ADR 0054: Control patterns suggest, a person links

## Context

Issue #103. The same controls (an API gateway, encryption at rest, audit logging) answer the same threats on every
architecture. Typing them in again is slow, and a tool that marks threats as mitigated by itself would break the rule
that ratings are the analyst's judgement.

## Decision

- **Eight built-in patterns** in code (`domain::threat::patterns`), each with a key, the control it creates (name,
  description, type, category), the component types it suits and the threat categories it addresses. They are not
  stored, so they do not need a migration to change; a key is never reused for another meaning.
- **Suggestions are computed on read** for one component: the *open* threats that target the component in one of the
  pattern's categories and are not yet linked to the pattern's control on that component. They are shown as "suggested as covered".
- **Accepting links one threat.** `POST …/pattern-suggestions/accept` with a pattern key and a threat id creates the
  pattern's control on the component the first time (status `planned`, remembered in `tm_control_patterns`) and links the threat to
  it; later calls reuse that control. **Nothing else changes**: not the threat's status, ratings or treatment, and
  not the control's status. The control is verified like any other (evidence), and only then do the flags and the
  requirement report count it.
- **Marker:** `GET …/pattern-controls` lists the controls that came from a pattern with their components; the diagram
  draws "Pattern N" below such a component (text, not colour alone).
- **Tenancy:** the path is under `/threat-models/{id}` (guard). The component and the threat in the body must belong to
  that threat model and the threat must target the component (`404` otherwise).

## Consequences

Deleting the control removes its pattern row and links with it. A user can edit or rename the created control freely.
