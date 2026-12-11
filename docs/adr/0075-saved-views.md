---
title: Saved views
type: adr
status: accepted
date: 2026-12-11
tags: [ux, api, storage]
related: [0072-context-menus-for-quick-edits.md]
---

# ADR 0075: Saved views

## Context

Filters and sort of the lists are remembered per browser only. Recurring reviews ("open critical threats", "untested
transitions") were rebuilt by hand and could not be shared (#146).

## Decision

A **view** is a named state of one list of a project: `area` (`threats`, `test-cases`, `dr-<kind>`), `name`, and a JSON `state`
that the page defines (filters, grouping, sort). It is stored in `saved_views` (migration 0040) and shared with every user of
the tenant who can open the project.

- `GET/POST /projects/{id}/views`, `PUT/DELETE /projects/{id}/views/{viewId}`. The project id is in the path, so the tenant
  guard covers it; a view id is an item of the project (storage looks it up with the project id), like webhooks.
- The server does not interpret the state, only that it is an object of at most 16 KB. A name is unique per project and
  area (`409`), at most 50 per area. Writing needs the Editor role (by method), reading the User role.
- Applying a view sets the page's filters in the browser; it changes no data. The browser still keeps its last state as before.
- A state with a value the page no longer knows (a removed column or status) is applied as far as it fits and the rest is ignored.

## Consequences

- Any editor can rename, replace or delete a shared view; there is no owner check (last write wins, as for webhooks).
- The UI is one component, `tm-saved-views`, used by the threats tab, the Test Cases page and the table of every disaster
  recovery list.
