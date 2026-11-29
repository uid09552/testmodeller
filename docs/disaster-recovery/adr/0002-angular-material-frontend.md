---
title: "ADR-0002: Angular with Angular Material for the UI"
type: adr
status: accepted
tags: [adr, frontend, angular]
created: 2026-09-27
updated: 2026-09-27
related: [architecture-overview]
---

> **Imported from the dra-plan project** (now merged into TestModeller, see ADR 0032). Kept as background and requirements. Where this text says *scenario* or *component/microservice*, TestModeller says *disruption* and *element*; where it names dra-plan's own stack (Angular Material, Keycloak organizations, `/api/v1/services/…`), the TestModeller design in 10-disaster-recovery.md applies.


# ADR-0002: Angular with Angular Material for the UI

## Context
The UI is dominated by forms and workflows (multi-step wizards, editors, checklists), and it has to be accessible and consistent.

## Decision
Use Angular (standalone components, signals) with Angular Material (Material 3 theming) as the only component library.

## Consequences
- Material Stepper, Forms and CDK cover the wizard and runbook UX well.
- A consistent, accessible design system with little custom styling.
- The team follows Angular's opinionated structure and tooling (Angular CLI).
