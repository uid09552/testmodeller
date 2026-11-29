---
title: 0036. The UI uses Material Design (Angular Material)
type: adr
status: accepted
date: 2026-11-29
tags: [ui, frontend, design-system]
related: [../../DESIGN.md, 0014-siemens-ix-design-system.md, 0025-ix-lazy-loader.md, ../specification/06-ui.md, ../guides/angular-coding-guide.md]
supersedes: [0014-siemens-ix-design-system.md, 0025-ix-lazy-loader.md]
---

# 0036. The UI uses Material Design (Angular Material)

## Context

ADR 0014 adopted Siemens iX. In practice the UI was broken: iX is a set of Stencil web components that
Angular only wraps. Their properties arrive after the element initialises, overlays and menus render
outside Angular's control, forms need custom-event plumbing (`valueChange` with `detail`), the shell
and slots depend on iX internals, and jsdom cannot run the elements, so specs rendered inert stand-ins and
tested very little of the real DOM. The lazy loader of ADR 0025 added a second moving part.

## Decision

- Use **Material Design 3 through Angular Material** (`@angular/material`, `@angular/cdk`, same minor as
  Angular) as the design system. Icons are Material Symbols, bundled with `@fontsource/material-symbols-outlined`.
- `DESIGN.md` stays the binding guide, rewritten for Material: component map, `--mat-sys-*` system tokens plus a
  small `--tm-*` set for what Material lacks (spacing scale, status roles success/warning/caution, shell
  geometry), `tm-*` type classes, button hierarchy, accessibility and the review checklist.
- Components are standalone and import the specific `Mat*Module` they use. There is no lazy loader: Angular
  Material is Angular, so it is tree-shaken and type-checked in templates.
- Where Material has no component, the app has a small shared component (`tm-pill`, `tm-kpi`,
  `tm-empty-state`, `tm-message-bar`, `tm-page-header`, `tm-breadcrumb`) built from Material parts and tokens.
- Overlays: `MatDialog`, a `ConfirmService` over it, and a `ToastService` over `MatSnackBar`.
- The system colour scheme decides light or dark (`color-scheme: light dark`); `data-color-scheme` on
  `<html>` forces one.
- The agent layer follows: `AGENTS.md` rule 9, `CLAUDE.md`, `UX_AGENT.md`, the `ux` agent and skill
  (Claude and Copilot), `frontend-dev` and `reviewer` agents, the Angular skill and instructions.

## Consequences

- Specs mount the real components, so they test what the user sees.
- One framework, one change-detection model, forms with `formControl`/`ngModel` or plain signals.
- The Siemens look is gone; the palette is changed in one place (`src/styles/_theme.scss`).
- Material majors follow Angular's; `DESIGN.md` lists the version it was written against.
- ADR 0014 and 0025 are superseded.
