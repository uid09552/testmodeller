---
title: 0038. Sections in the top bar, a drawer that follows the section
type: adr
status: superseded
date: 2026-11-29
tags: [ui, frontend, navigation]
related: [0004-explorer-tree-in-nav.md, 0036-material-design-system.md, 0037-bootstrap-grid-for-layout.md, ../specification/06-ui.md]
---

# 0038. Sections in the top bar, a drawer that follows the section

## Context

ADR 0004 put the project tree in the navigation drawer, and the cross-project views (Test cases, Coverage,
Traceability, DR cockpit, AI proposals) below it as drawer links. The tree is long, so the links were pushed off
screen, the views were hard to tell apart from the tree, and each cross-project page carried its own project select.

## Decision

- The **top bar is the main selector**: Explorer, Test cases, Coverage, Traceability, DR cockpit, AI proposals
  (`nav-sections.ts`). The section comes from the URL (`NavState`); what the Explorer's tree opens (models, threat
  modeling, a project's disaster recovery pages) belongs to Explorer.
- The **left drawer follows the section**: the project tree in Explorer, a project list in Test cases, Coverage and
  Traceability, none in DR cockpit and AI proposals. The project chosen in the list is shared (`ProjectScope`) and is
  the only project select of those pages.
- A tree shows its hierarchy with guide lines, elbows and a dot at each leaf; a flat list shows the same dot as a
  bullet. Tree nodes are prefixed with their kind: `TM:` test model, `TRA:` threat risk analysis, `DR:` disaster
  recovery. The prefix is display only: stored names are unchanged.
- The Explorer page fills the content area (a grid of cards), listing every project when nothing is selected.

## Consequences

- Supersedes the drawer layout of ADR 0004; the tree itself is unchanged.
- The breadcrumb is hidden in the top bar below 1500 px, where the sections need the room.
- Pages that need exactly one project (Coverage, Traceability) get the first project when none is chosen.
