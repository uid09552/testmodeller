---
title: Test-centric view: column filters, grouping and Azure DevOps links
type: adr
status: accepted
date: 2026-12-07
tags: [api, test-cases, ui, ag-grid, azure-devops]
related: [0069-test-case-paging.md, 0047-server-side-threat-table.md, 0048-issue-tracker-tickets.md]
---

# ADR 0070: Test-centric view: column filters, grouping and Azure DevOps links

## Context
ADR 0069 made the Test Cases page lazy, and dropped its grouping and filters that needed every row. People work
with test cases like with a spreadsheet: filter each column from its list of values, group by type, sort, and see
which test cases are linked to Azure DevOps work items.

## Decision
- **Multi-value filters on the server.** `GET /test-cases` takes comma-separated lists for `projectId`,
  `componentId`, `featureId`, `status`, `origin`, `category`, `polarity` and `links`; the values of one list are
  alternatives, the lists together are all required. Unknown values are `400`, ids of another tenant `404`.
  The category and type of a test case are its tags (`unit`, `integration`, `feature`; `positive`, `negative`);
  without the tag they are `feature` and `positive`, as in the model editor.
- **Facets.** `GET /test-cases/facets?field=` counts the matching test cases per value of one column, ignoring
  that column's own filter, so an Excel-style list shows what else could be ticked.
- **Groups.** `GET /test-cases/groups?by=` counts the matches per value of one field. A group's rows are the list
  with the group's key as the filter, as in the threat table (ADR 0047). Grouping by model is not offered: a test
  case can be assigned in several models and would be counted in each.
- **Azure DevOps links need no tracker connection.** A link is an Azure DevOps Services link when the host of its
  backlog or implementation URL is `dev.azure.com` or `*.visualstudio.com`; the server classifies it as
  `azure-devops`, `other-link` or `none` (the field `links`), and the browser says what it points to from the
  path (`_workitems/edit/42`, `pullrequest/7`, `_git/`). Nothing is read from or written to Azure DevOps, so no
  secret is involved. Azure DevOps Server (on premises) hosts cannot be told from other hosts and count as other
  links. Creating work items from test cases through the project's tracker connection (ADR 0048) is not part of
  this change.
- **UI.** A Material button per column opens a menu with a search box and a checkbox per value (`mat-menu`,
  `mat-checkbox`); a Material select chooses the grouping; the table is the infinite-row-model grid with group
  header lines. The old per-model dropdowns, category chips and type radios are replaced by the column filters.

## Consequences
- Facet and group queries scan the tenant's rows with `GROUP BY` (one request per open filter list or grouping,
  not per row); at 100,000 test cases they stay far below a second in the tests of ADR 0069's size.
- The filter state is saved in the browser under a new key; filters saved by the previous page are ignored.
