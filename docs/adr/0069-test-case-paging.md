---
title: Test case paging, lazy loading and the 100,000 limit
type: adr
status: accepted
date: 2026-12-07
tags: [api, paging, test-cases, ui, ag-grid, scale]
related: [0027-threat-model-list-paging.md, 0047-server-side-threat-table.md, ../specification/05-api.md, ../specification/06-ui.md]
---

# ADR 0069: Test case paging, lazy loading and the 100,000 limit

## Context
The Test Cases page read every model of the tenant, every test case of each model, and filtered, sorted and
grouped them in the browser. `GET /models/{id}/test-cases` returned all test cases unpaged and the global search
read them all as well. That works for a few thousand test cases and not for a tenant with 100,000.

## Decision
- **A tenant-wide list.** `GET /test-cases` filters, sorts and pages on the server, as the threat table does
  (ADR 0047): `limit` (1 to 200, default 100), `offset` for random access, `projectId`, `componentId`, `featureId`,
  `modelId`, `status`, `origin`, `category`, `polarity`, `links`, `q` and `sort`. The page carries `total`. Each row
  is the test case with its project, component, feature and the model and state of its first state assignment.
  Ids in the query are checked against the tenant (`404`), and the SQL filters by the tenant as well.
- **A stable number.** `test_cases.number` is an identity column; it is shown as `TC-n`, sorts by an index and
  is found by the search box. The old display id (`<model>_<seq>`) was computed in the browser per model and
  cannot be paged. The model editor keeps its own numbers.
- **The tenant is on the row.** `test_cases.tenant_id` (set at insert and on move) makes the list, the count and
  the limit index lookups instead of joins. Indexes: `(tenant_id, number)`, `(tenant_id, name, id)`,
  `(tenant_id, updated_at, id)`, status, origin, a GIN index on tags and the assignments by test case.
- **The limit.** A tenant holds at most 100,000 test cases. A counter table (`tenant_test_case_counts`, kept by
  triggers, so cascade deletes count too) is read before every insert; the 100,001st answers `409`
  (`StorageError::Conflict`). Counting rows would cost one scan per insert, which bulk generation multiplies.
- **The model list is paged.** `GET /models/{id}/test-cases` takes `limit` and `cursor` and answers
  `{items, nextCursor}`, like the feature list. Callers that need all of a model (the editor, the generator, the MCP
  tool) follow the pages.
- **Lazy loading in the UI.** The Test Cases page uses AG Grid's infinite row model: 100 rows per request, 50
  blocks at most. Grouping and the summary counts that need every row are dropped; the filters and the
  Explorer's tree narrow instead. The Gherkin export reads up to 2,000 matches. The global search asks
  `GET /test-cases?q=` (50 hits) once typing pauses.

## Consequences
- With 100,000 test cases a page, a deep offset, a name sort and a text search each answer in well under a
  second (measured in `tests/test_case_paging.rs`: 46 to 194 ms).
- The text search is a case-insensitive `ILIKE` over name, description, preconditions and tags, filtered by the
  tenant first; it scans the tenant's rows. A trigram index would help beyond 100,000 and needs the `pg_trgm`
  extension, which this change does not assume.
- `GET /features/{id}/test-cases` keeps its cursor paging without `total`; the tenant list is the one for tables.
- The Test Cases page lost grouping. Screenshots of that page need to be refreshed with the next run of the
  screenshot script.
