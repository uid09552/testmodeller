# 42. Phase stepper and quick links instead of a flat tab bar

Date: 2026-11-29

## Status

Accepted. Replaces the tab bar of [ADR 0040](0040-dr-header-menu-and-guided-tour.md) for the page list (the status
circles and the guide's tour stay).

## Context

The disaster recovery view had 15 tabs and the threat model 12 in one flat row: hard to scan, no sense of order or
progress, and more pages meant more crowding (issue #72).

## Decision

One shared component, `tm-phase-nav`, shows the pages of a view in phases:

- a one-line stepper of the phases (`tm-tour`), each step with its progress, the current phase highlighted;
- below it, collapsible quick links: a Material card per phase in a Bootstrap `row` of `col-*` cells, with a
  `mat-nav-list` of every page, its icon and status circle.

Navigation is free: no page is locked behind another. A phase is done when all its pages that can be completed are,
started when some are. The status comes from the plan's data, not from visits. Disaster recovery has five phases and
keeps *Plan* as its own action in the header, beside the readiness and the next step; the threat model has four.
Routes and URLs do not change.

## Consequences

- Adding a page means adding it to a phase definition (`DR_PHASES`, `TM_PHASES`); a test checks that each page is in
  exactly one phase.
- A warning state for "attention required" is not part of this change; `DotState` has done, started and open.
