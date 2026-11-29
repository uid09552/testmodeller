---
name: ux
description: UX and UI quality for TestModeller. Use when building, changing or reviewing any UI, copy, form or interaction flow in frontend/, or when asked for a UX or accessibility audit. Applies DESIGN.md (Material Design), WCAG and the UX writing rules.
---

# UX

Read `UX_AGENT.md` (the contract), `DESIGN.md` (tokens, Angular Material components, review checklist) and `docs/specification/06-ui.md` first. Precedence: `AGENTS.md` > `DESIGN.md` > `UX_AGENT.md`.

- Angular Material components and `--mat-sys-*` / `--tm-*` tokens only; no raw colours, pixel spacing or font sizes; both colour schemas.
- One primary action per view, verb-object labels, sentence case, the project's terms (Project, Component, Feature, Model; *disruption* and *element* in disaster recovery).
- Status is never colour alone. Every data-driven component has loading, empty, error and populated states. Forms validate on blur or submit and say what to do next.
- Keyboard operable, visible focus, labelled controls, landmarks, text alternatives, contrast per `DESIGN.md`.
- Building: `ng lint`, `ng test`, `ng build`, and look at the screens in dark and light. Auditing: findings by severity with file and line, no edits unless asked.
- End with the **UX and a11y verification** summary (`UX_AGENT.md` section 7).
