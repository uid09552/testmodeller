---
title: Server-side threat table (filter, sort, group, lazy loading)
type: adr
status: accepted
date: 2026-12-06
tags: [api, paging, threat-model, ui, ag-grid]
related: [0027-threat-model-list-paging.md, 0036-material-design-system.md, ../specification/05-api.md, ../specification/09-threat-modeling.md]
---

# ADR 0047: Server-side threat table (filter, sort, group, lazy loading)

## Context

A threat model can hold 10,000 threats (rule suggestions over a large architecture produce many candidates).
The Threats tab filtered and sorted a list the browser had loaded in full and drew every row, so the tab
became slow, and people asked for a spreadsheet-like table: filters, sorting, grouping, scrolling through
everything without waiting. The list was already paged (ADR 0027), but only with a forward cursor and no
filters, so a client could not jump to row 8,000 or ask how many open critical threats there are.

## Decision

- **The server filters, sorts and groups.** `GET /threat-models/{id}/threats` takes `q`, `status`,
  `category`, `origin`, `level` (with `levelView`), `target`, `flag`, `treatment` and `owner`, each a
  comma-separated list (OR within a parameter, AND between them; `none` means "not set" for `level` and
  `owner`), `sort` (`field:asc|desc`, several allowed, ties by number) and `offset` for random access. The
  page carries `total`, the number of matches. `GET /threat-models/{id}/threats/groups?by=…` counts the
  matches per value of one field, in a fixed order, and its `key` is the filter value that loads the group.
- **In memory, after the computed fields.** Levels, flags and effective status depend on controls, tests
  and today's date, so the server computes the threat list as before (ADR 0027) and then filters, sorts and
  slices it. 10,000 threats take well under a second; SQL filtering would duplicate the risk rules.
- **Targets are checked.** A `target` id that is not a component or flow of the path's threat model is a
  `404`, so an id of another tenant never matches (AGENTS.md rule 10).
- **The table is AG Grid's infinite row model** (Community, already used by the test case grid). It asks
  for rows by range as they scroll into view, 100 per request, and keeps at most 50 blocks. AG Grid's row
  grouping is Enterprise only, so grouping is ours: the grid's flat row space is a header line per group
  followed by the group's threats; a range maps to one request per group it touches, with the group's key
  as an extra filter. Collapsing a group removes its rows from the space. Filters are Material selects
  above the grid (not AG Grid's column filters), sorting is by column header (shift-click for several).
  Filters, grouping, sort and column widths are remembered in local storage.
- The existing cursor paging keeps working unchanged; `offset` and `cursor` cannot be combined.

## Consequences

- The Threats tab stays fast at 10,000 threats; only what is on screen is drawn and loaded.
- The other threat model tabs (risks, report, diagram badges) still load all threats through the store.
  Moving them to the server queries is a follow-up.
- Each request loads the whole threat model aggregate. If that becomes the bottleneck, cache the computed
  list per threat model version rather than moving the risk rules into SQL.
