---
title: 0039. The Explorer is always visible; one global search
type: adr
status: accepted
date: 2026-11-29
tags: [ui, frontend, navigation, search]
related: [0004-explorer-tree-in-nav.md, 0038-top-bar-sections-and-contextual-drawer.md, ../specification/06-ui.md]
supersedes: [0038-top-bar-sections-and-contextual-drawer.md]
---

# 0039. The Explorer is always visible; one global search

## Context

ADR 0038 put sections in the top bar and let the drawer change with them. In use that meant the Explorer, the
one place that holds everything, was hidden on some pages, and the top bar duplicated what the Explorer and the
model editor already reach. The *DR cockpit* page only listed readiness per project, and the *AI proposals* page
only duplicated the accept and reject cards of the AI chats.

## Decision

- **One navigation: the Explorer**, in the left drawer, on every page. There is no section bar and no *AI proposals* or
  *DR cockpit* page. *Test cases*, *Coverage* and *Traceability* are links in the model editor's toolbar (left of the
  Canvas / Table / Present switch) and buttons on the Explorer page of a project, component and feature. Disaster
  recovery readiness per project is on the Explorer overview. The drawer is titled *Explore projects*; the DR bar
  has an *Explore projects* link next to the service's name and tier.
- The cross-project pages follow the project selected in the tree (`ProjectScope`) and keep their own project select.
- **A global search** (Ctrl+K and the top bar button) finds navigation, Explorer entries and database items (test
  cases). It ranks with tolerant matching (case, accents, any word order, abbreviations, one typo, recency) and
  accepts a kind prefix (`testcase:`) that it also proposes, with counts. Test cases are read from the server when
  the dialog opens. No new endpoint is needed.

## Consequences

- Supersedes ADR 0038; the tree stays the drawer, as ADR 0004 set.
- `/disaster-recovery/cockpit` redirects to the Explorer. The API endpoint `GET /dr/cockpit` is unchanged and feeds
  the Explorer overview. The proposals endpoints are unchanged.
- The search covers what the client already holds plus test cases; other database items (threats, controls, DR
  items) can be added as providers of `SearchIndex` without changing the dialog.
