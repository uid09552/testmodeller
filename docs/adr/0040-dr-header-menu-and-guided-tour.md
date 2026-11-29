---
title: 0040. Disaster recovery pages as tabs with status circles; the guide as a one-line tour
type: adr
status: accepted
date: 2026-11-29
tags: [ui, frontend, disaster-recovery, navigation]
related: [0033-project-is-the-it-service.md, 0039-explorer-always-visible-and-global-search.md, ../specification/06-ui.md]
---

# 0040. Disaster recovery pages as tabs with status circles; the guide as a one-line tour

## Context

The project tree listed fifteen disaster recovery pages below each project, which made the Explorer long and
hid the structure of a plan. The guide itself spent about 180 px on a two-line title, a readiness line, a wrapped
stage list and a stage head with a paragraph, so the forms started low on the page.

## Decision

- The tree has **one *DR: Disaster recovery* row** per project. It opens the disaster recovery view, which has its
  own **tab bar**, as in the threat model: every page in one flat list in the order a plan is built (Guide first,
  the main view), with no sub-menus (`dr-menu.ts`). Search still finds every page.
- Both tab bars (threat model and disaster recovery) show a **status circle** in each tab: green when the tab's
  content exists and nothing is left to review, yellow when part of it does, hollow when it is empty
  (`tm-state-dot`, rules in the UI spec).
- The guide's stages are a **guided tour** in one line: a dot per stage (check, dots or number), joined by a line,
  with a short label. The page header, readiness, stage head (title, state, intro, link) and the questions are
  one or two lines. Page titles are one line app-wide: `tm-page-header` puts the subtitle after the title.

## Consequences

- The Explorer shows hierarchy only; the plan's structure lives in the plan.
- Fifteen tabs do not fit a narrow window; the tab bar pages them with its arrows, as it does for the threat model's twelve.
- The plan's counts live in `DrContext`, shared by the guide and the tabs, and are re-read after a change.
- DESIGN.md has the rule "headers are one line".
