---
title: API
type: specification
status: draft
tags: [api, rest, contract]
related: [02-domain-model.md, 06-ui.md, 07-ai-integration.md]
---

# API

REST/JSON under `/api/v1`. Errors use RFC 7807 problem details. Updates of versioned entities require `If-Match: <version>` (exceptions below).

**The source of truth is [openapi.yaml](openapi.yaml). It must not be changed without explicit user approval.**

## Resource groups
| Tag | Scope |
| --- | --- |
| Projects | CRUD, explorer tree, search (names, descriptions and tags) |
| Components | CRUD under a project, delete with `cascade`, duplicate (with its features and models) |
| Features | CRUD under a component, move, duplicate (with its models), `scenarioDescription`, tags |
| Tags | `tags[]` on projects, components, features, models, test cases and threat models; one rule and the update semantics in the `Tags` schema (ADR 0046) |
| Models | CRUD under a feature, atomic graph save (`PUT`, with the editor's opaque `layout`), duplicate, validate, versions, compare two versions, restore |
| States / Transitions | Fine-grained CRUD within a model (transition = model step) |
| TestCases | CRUD under a feature (manual), move, steps embedded, optional `implementationUrl` and `backlogUrl`, `threatIds` (threats of the project's threat model it covers), read-only `lastResult` |
| Assignments | Assign test cases to states/transitions; list per test case, state, transition, model |
| Generation | Generate test cases from a model (optionally saved and assigned) by criterion: `state`, `transition`, `transition-pair`, `bounded-paths`, `prime-paths`, `reach-element` (shortest path to `targetId`), `requirement` (one path per requirement tag of the model's elements), `sneak-path` (events a state does not allow, expected to be rejected) or a seeded weighted `random` walk with stop conditions (`stopAfterTests`, `stopAtCoverage`); test data per path from variable partitions (`data`: `boundary` or `pairwise`, `maxDataRows`); composition across the models of a feature linked by shared states (`compose`); simulate one step of a model |
| Coverage | Per model, feature, component (states, transitions and requirement tags); stale generated test cases of a model |
| Trash | `POST /trash/{id}/restore` undoes the delete of a test case within 15 minutes (ADR 0074) |
| SavedViews | Named, shared views of a project's lists (`/projects/{id}/views`): list by area, save, rename or replace, delete (ADR 0075) |
| TestResults | Import JUnit XML / Cucumber JSON results for a project, result history per test case, trends of a project (`/projects/{id}/test-results/trends`: pass rate per run, flaky tests, results per model; computed, ADR 0073) |
| Traceability | Read-only trace of backlog items and of requirement tags on model elements to test cases, model elements and implementation links, with gaps |
| Export | JSON/CSV/Gherkin/Playwright export, JSON import |
| AI | Async proposal jobs, list/accept/reject proposals |
| Settings | AI provider settings |
| ThreatModel | One threat model per project (`/projects/{id}/threat-model`); under `/threat-models/{id}`: scope and risk thresholds, diagram `layout` (opaque, own `layoutVersion`), summary, and CRUD of zones, architecture components, assets, data flows, threats, controls and security tests; suggest threats (STRIDE rules), bulk status, generate security tests, manual results, convert a security test into a feature test case. See [09-threat-modeling.md](09-threat-modeling.md) |
| ApiKeys | The caller's own API keys for the MCP endpoint, or upload-only keys for one project's test results (`projectId`): list, create (key shown once), revoke (`/me/api-keys`). See [08-usermanagement.md](08-usermanagement.md#api-keys) |
| Notifications | `GET /me/notifications?mine=` (acceptances ending within 30 days, overdue DR actions, waiting proposals; live, unread first) and `POST /me/notifications/read` (`keys` or `all`); the caller's own account, so every role; read state per user |
| CiConnection | A project's CI connection (`/projects/{id}/ci`, GitHub Actions or Azure Pipelines): the token is sealed and never returned; `POST …/ci/sync` and a ten-minute job read the latest JUnit or Cucumber artefact and import it as runs with their source (ADR 0079) |
| Audit | `GET /audit` (filters `actor`, `area`, `from`, `to`, `limit`) and `GET /audit/export` (CSV): who changed what and when across all areas, never content; Admin only (ADR 0077) |
| Webhooks | Signed outbound webhooks of a project (`/projects/{id}/webhooks`): CRUD, rotate the secret, send a test, list deliveries. Events `testCases.generated`, `results.imported`, `proposal.decided`. See [Webhooks](#webhooks) |
| StrideMatrix | STRIDE per element of a threat model: `GET /threat-models/{id}/stride-matrix`, the walkthrough of the data flows (`GET …/stride-walkthrough`), record "considered, no threat" (`POST …/stride-matrix/considered`, note optional, `DELETE …/considered/{item}`), record (`POST …/stride-matrix/not-applicable`, reason required) or take back (`DELETE …/not-applicable/{item}`) a not-applicable decision. The threat model's `method` (`tra` or `stride`) is set on create and replace. See [09](09-threat-modeling.md#stride-method) |
| Tracker | Issue tracker of a project (`/projects/{id}/tracker`): Jira Cloud, Jira Data Center or Azure DevOps (PAT) connection, test, create a ticket for a threat or control, sync status, inbound webhook. See [Issue tracker](#issue-tracker) |
| Requirements | Tenant catalogues (`/requirement-catalogs`: starter or CSV, import, delete) and the mapping of a threat model (`/threat-models/{id}/requirements`, `…/report`, `PUT …/{item}`). See [Requirements](#requirements) |
| UseCases | Use cases of a threat model (`/threat-models/{id}/use-cases`, `…/derive`, `…/{item}/misuse`). See [Use cases](#use-cases) |
| ControlPatterns | Built-in control patterns (`/control-patterns`), suggestions per component and accepting one threat. See [Control patterns](#control-patterns) |
| ArchitectureTasks | Tasks computed from the architecture (`/threat-models/{id}/tasks`, dismiss and reopen) and the component type palette (`/component-types`). See [Architecture tasks](#architecture-tasks) |
| Imports | Import an architecture from `.tm7`, JSON or CSV with a preview (`/threat-models/{id}/imports/preview`, `…/accept`). See [Imports](#imports) |
| Drift | Compare a source with the model (`/threat-models/{id}/drift`). See [Drift](#drift) |
| Templates | Templates and linked threat models. See [Templates](#templates) |
| Management | Management view, gate, security debt. See [Management](#management) |
| AttackTrees | Goals and steps. See [Attack trees](#attack-trees) |
| Releases | Release baselines and the change log. See [Releases](#releases) |
| Protocols | Protocol catalogue, services of components, attack surface. See [Protocols and services](#protocols-and-services) |
| Comments | Comments on threats, controls, components and flows. See [Comments](#comments) |
| Mcp | Model Context Protocol endpoint for AI clients such as VS Code (`POST /mcp`); see [MCP tools](#mcp-tools) |
| System | Health |

## MCP tools

`POST /api/v1/mcp` speaks MCP over Streamable HTTP: JSON-RPC 2.0 in the body, a
JSON response (no SSE stream; `GET` is `405`). Two protocol eras are served: the handshake revisions (`2025-06-18` preferred, `2025-03-26`, `2024-11-05`) and the stateless revision `2026-07-28` (no `initialize`, no sessions, no `ping`; `server/discover`; the version, `Mcp-Method` and `Mcp-Name` in headers; `resultType` on results). The era is taken from `_meta` or `MCP-Protocol-Version`; a request that names neither is a handshake-era request. See [ADR 0024](../adr/0024-mcp-stateless-revision.md).
It is authenticated with an API key (`Authorization: Bearer tm_…`), never a
JWT. Each tool is a task-level aggregate of the REST operations above and runs
them in-process as the key's tenant and role, so the tenant guard, the role rule,
validation and error mapping are the API's own. A failed operation becomes a tool
result with `isError: true` and the problem details as text; it is not a JSON-RPC
error. Tools that write (marked ✎) need a key with the `Editor` role.

| Tool | Arguments | Aggregates |
| --- | --- | --- |
| `tm_list_projects` | `limit?`, `detail?` | `GET /projects` (pages up to `limit`) and `GET /projects/{id}/tree` for each |
| `tm_search` | `projectId`, `query`, `types?`, `limit?` | `GET /projects/{id}/search`; matches names, descriptions and tags |
| `tm_get_model` | `modelId` | `GET /models/{id}`, `POST /models/{id}/validate`, `GET /models/{id}/coverage` |
| `tm_save_model` ✎ | `featureId` (create) or `modelId` (replace), `name`, `states`, `transitions`, `description?` | `POST /features/{id}/models`, or `GET` + `PUT /models/{id}` with the current version |
| `tm_generate_test_cases` ✎ | `modelId`, `criterion?` (default `transition`; also `requirement`, `sneak-path`), `seed?`, `maxPathLength?`, `data?`, `maxDataRows?`, `compose?`, `save?` | `POST /models/{id}/generate` |
| `tm_list_test_cases` | `featureId` or `modelId`, `limit?`, `detail?` | `GET /features/{id}/test-cases` or `GET /models/{id}/test-cases` (following the pages) |
| `tm_export` | `projectId`, `format` (`gherkin`, `csv`, `json`, `playwright`), `featureId?`, `componentId?` | `GET /projects/{id}/export` |
| `tm_import_test_results` ✎ | `projectId`, `format` (`junit`, `cucumber`), `content`, `dryRun?` | `POST /projects/{id}/test-results` |
| `tm_get_coverage` | one of `modelId`, `featureId`, `componentId` | `GET /{models,features,components}/{id}/coverage` |
| `tm_get_traceability` | `projectId` | `GET /projects/{id}/traceability` |
| `tm_get_threat_model` | `projectId` | `GET /projects/{id}/threat-model`, `…/summary`, `…/threats`, `…/controls` |
| `tm_request_ai_proposals` ✎ | `featureId`, `kind`, `modelId?`, `prompt?`, `count?` | `POST /ai/proposals`, then polls `GET /jobs/{id}` for up to 30 s; still running, it returns the `jobId` |
| `tm_get_ai_job` | `jobId` | `GET /jobs/{id}`, and `GET /proposals/{id}` for each proposal of a succeeded job |
| `tm_list_proposals` | `projectId`, `status?`, `limit?`, `detail?` | `GET /projects/{id}/proposals` |
| `tm_decide_proposal` ✎ | `proposalId`, `decision` (`accept`, `reject`), `payload?` | `POST /proposals/{id}/accept` or `/reject` |
| `tm_get_project_status` | `projectId` | `GET /projects/{id}/tree`, per model `GET /models/{id}`, `POST /models/{id}/validate` and `GET /models/{id}/coverage` (at most 50 models), `GET /projects/{id}/traceability` and `GET /projects/{id}/proposals?status=pending` |
| `tm_triage_failures` | `projectId`, `limit?` | `GET /projects/{id}/traceability` and `GET /models/{id}`: failed or errored last results grouped by the state or transition their test case is assigned to, most failures first; failures with no assignment are listed apart |
| `tm_update_test_case` ✎ | `testCaseId`, any of `name`, `description`, `preconditions`, `priority`, `status`, `tags`, `implementationUrl`, `backlogUrl`, `steps` | `GET` + `PUT /test-cases/{id}` with the current version; omitted fields, assignments and threat links are kept |
| `tm_set_tags` ✎ | `kind` (`project`, `component`, `feature`, `model`, `testCase`, `threatModel`), `id`, and `tags` (replace all) or `add` and `remove` | `GET` + `PATCH` of `/projects/{id}`, `/components/{id}`, `/features/{id}`, `/models/{id}`, `PUT /test-cases/{id}` or `PUT /threat-models/{id}` with the current version; everything else of the element is kept; tags are cleaned as in ADR 0046 (trimmed, de-duplicated ignoring case, at most 20 of 40 characters) |
| `tm_compare_model_versions` | `modelId`, `from`, `to?` | `GET /models/{id}/versions/compare` |
| `tm_patch_model` ✎ | `modelId`, `name?`, `description?`, `addStates?`, `addTransitions?`, `removeStateIds?`, `removeTransitionIds?` | `GET` + `PUT /models/{id}` with the current version; removing a state removes its transitions |
| `tm_tra_create` ✎ | `projectId`, `name?`, `scope?`, `objectives?`, `assumptions?`, `exclusions?` | `GET /projects/{id}` (for the default name), `POST /projects/{id}/threat-model` (409 when it has one) |
| `tm_tra_get_stride_matrix` | `projectId` | `GET /projects/{id}/threat-model`, `GET /threat-models/{id}/stride-matrix`; returns the `method` and the matrix |
| `tm_tra_set_stride_cell_not_applicable` ✎ | `projectId`, `kind`, `targetId`, `category`, `reason` (or `remove` with a decision id) | `POST` and `DELETE …/stride-matrix/not-applicable`; Editor |
| `tm_tra_get_requirements` | `projectId` | `GET /projects/{id}/threat-model`, `GET /threat-models/{id}/requirements/report`; per catalogue the items, those covered by a verified control, counts per status and the gaps |
| `tm_tra_summary` | `projectId` | `GET /projects/{id}/threat-model`, `GET /threat-models/{id}/summary` |
| `tm_tra_list` | `projectId`, `collection` (`zones`, `components`, `assets`, `flows`, `threats`, `controls`, `security-tests`, `baselines`), `limit?`, `detail?` | `GET /threat-models/{id}/{collection}`, following the pages of threats, controls and security tests |
| `tm_tra_save_item` ✎ | `projectId`, `collection` (the first seven above), `item`, `itemId?` | `POST /threat-models/{id}/{collection}`, or with `itemId` `GET` + `PUT` with the current version, the given fields over the stored ones |
| `tm_tra_delete_item` ✎ | `projectId`, `collection`, `itemId` | `DELETE /threat-models/{id}/{collection}/{itemId}` |
| `tm_tra_suggest_threats` ✎ | `projectId` | `POST /threat-models/{id}/threats/suggest` (STRIDE rules; candidates only) |
| `tm_tra_set_threat_status` ✎ | `projectId`, `threatIds`, `status` (`open`, `dismissed`), `reason?` (required for `dismissed`) | `POST /threat-models/{id}/threats/bulk-status` |
| `tm_dr_list_plans` | none | `GET /dr/cockpit` (projects with a plan) |
| `tm_dr_create_plan` ✎ | `projectId` | `POST /projects/{id}/dr` (409 when it has one) |
| `tm_dr_get_plan` | `projectId` | `GET /projects/{id}/dr`, `GET …/dr/readiness`, and the count of every kind (404 without a plan) |
| `tm_dr_update_plan` ✎ | `projectId`, `owner?`, `criticality?`, `mtpdMinutes?`, `rtoMinutes?`, `rpoMinutes?` | `GET` + `PATCH /projects/{id}/dr` with the current version; omitted fields are kept |
| `tm_dr_list_items` | `projectId`, `kind` (`elements`, `dependencies`, `business-impacts`, `disruptions`, `strategies`, `runbooks`, `tests`, `action-items`, `roles`, `communication-rules`), `limit?`, `detail?` | `GET /projects/{id}/dr/{kind}` |
| `tm_dr_save_item` ✎ | `projectId`, `kind`, `data`, `itemId?` | `POST /projects/{id}/dr/{kind}`, or with `itemId` `GET` + `PUT` with the current version, the given fields over the stored ones |
| `tm_dr_delete_item` ✎ | `projectId`, `kind`, `itemId` | `DELETE /projects/{id}/dr/{kind}/{itemId}` |
| `tm_dr_analyse` | `projectId`, `analysis` (`readiness`, `dependency-analysis`, `strategy-check`, `compliance`, `disruption-suggestions`) | `GET /projects/{id}/dr/{analysis}` |
| `tm_dr_get_handbook` | `projectId` | `GET /projects/{id}/dr/handbook` (Markdown of the live draft) |

The threat risk analysis (`tm_tra_*`) and disaster recovery (`tm_dr_*`) tools ([ADR 0045](../adr/0045-mcp-tools-for-tra-and-dr.md)) stay within what an assistant may do for a user: they read, create and change items, and delete items and confirm or dismiss threats (✎). They do not approve a plan version, declare or move a recovery run, delete a plan or a threat model, or call the AI drafting endpoints; those stay with a person in the UI. Items arrive as the kind's own input (unknown fields of a disaster recovery item are rejected, computed fields of a threat model item are ignored). Without a threat model or a plan the tools answer `isError` with the 404.

Names carry the `tm_` prefix so they do not collide with other servers' tools
(`search`, `export`). Listings take `limit` (1–500, default 100) and report
`truncated` when more exist; `detail` is `concise` (default: ids, names,
status, latest result) or `full` (every field), to keep results within
clients' tool-output limits. Every tool declares an `outputSchema` and the MCP
tool annotations (`readOnlyHint`, `destructiveHint`, `idempotentHint`).

**Enforced approval.** A client on the stateless revision that declares the `elicitation` capability cannot accept a proposal without its user: `tm_decide_proposal` with `accept` first answers `resultType: "input_required"` with an `elicitation/create` request and a signed `requestState` (valid 5 minutes, bound to the proposal, the payload and the caller); only a retry that carries that state and an `inputResponses` entry whose `action` is `accept` performs the accept. Declined, cancelled, tampered, expired or mismatched approvals change nothing. Rejecting needs no confirmation, and a client that cannot ask (an earlier revision, or no `elicitation`) keeps the plain call, so the guarantee holds against a model acting alone, not against a hostile client ([ADR 0029](../adr/0029-mcp-approval-and-tokens.md)).

**OAuth tokens.** When OAuth metadata is configured and the API validates JWTs, `/mcp` also accepts an access token whose `aud` contains the endpoint's URL (`<TM_PUBLIC_URL>/api/v1/mcp`, RFC 8707) beside API keys; its tenant and role claims apply on every call.

No tool accepts a proposal on its own: `tm_request_ai_proposals` and
`tm_get_ai_job` only return pending proposals, and `tm_decide_proposal` is a
separate, explicit call
(AGENTS.md rule 8).

## Conventions
- IDs are UUIDs; timestamps RFC 3339 UTC; fields camelCase.
- Pagination: `?limit=&cursor=`.
- Test cases scale to 100,000 per tenant ([ADR 0069](../adr/0069-test-case-paging.md), [0070](../adr/0070-test-centric-view.md)): `GET /test-cases` lists the tenant's test cases (`limit` 1–200, default 100, `offset`, `modelId`, and the comma-separated lists `projectId`, `componentId`, `featureId`, `status`, `origin`, `category`, `polarity`, `links`; `q`; `sort=number|name|status|updated|origin|type|category:asc|desc`) and answers `{items, total}`; each item has the test case, its stable `number` (shown as `TC-n`) and where it lives. `links` knows `azure-devops` (a backlog or implementation link to `dev.azure.com` or `*.visualstudio.com`), `other-link`, `none`, `implemented`, `unimplemented`, `backlog`. `GET /test-cases/facets?field=` answers the values of one column (`project`, `component`, `feature`, `status`, `origin`, `category`, `polarity`, `links`) with counts under the filters of the other columns, and `GET /test-cases/groups?by=` the groups with counts; a group's rows are the list with the group's key as the filter. `GET /models/{id}/test-cases` is paged with `limit` and `cursor`. A query id of another tenant is `404`; an unknown filter value, limit, offset or sort is `400`; creating the 100,001st test case of a tenant is `409`.
- AI endpoints may be slow: return `202` with a job resource, poll `/jobs/{id}`. `POST /ai/proposals` is rate limited per project and per tenant (`429`, see [07-ai-integration.md](07-ai-integration.md)).
- Concurrency: `PUT`/`PATCH` of a versioned entity require `If-Match`; mismatch returns `412`. Exceptions, which take no `If-Match`:
  - `PATCH /states/{id}` and `PATCH /transitions/{id}`: fine-grained edits of one element; the model's own version still guards `PUT /models/{id}`.
  - `POST /test-cases/{id}/expand`: creates one test case per row of the test case's data table (`dataTable` on the test case, ADR 0076, FR-155); response `{created, skipped}`; names that exist are skipped; `422` without a valid table.
  - `PUT /test-cases/{id}/assignments`, `PUT /states/{id}/test-cases/{tcId}` and `PUT /transitions/{id}/test-cases/{tcId}`: assignment links, which carry no version; the assign and unassign calls are idempotent.
  - `PUT /settings/ai`: a singleton without a version; the last write wins.
- Assignment targets must belong to a model of the test case's feature, otherwise `422`.
- The threat model lists of threats, controls, security tests and AI proposals are paged (`?limit=` 1–500, default 100, and an opaque `?cursor=`; the answer is `{items, nextCursor}`; a bad limit or cursor is `400`, [ADR 0027](../adr/0027-threat-model-list-paging.md)). The threat list also filters, sorts and jumps on the server ([ADR 0047](../adr/0047-server-side-threat-table.md)): `q`, `status`, `category`, `origin`, `level` (`levelView` `current` or `inherent`), `target`, `flag`, `treatment`, `owner` (comma-separated, OR within and AND between parameters, `none` for not set), `sort=field:asc|desc,…` and `offset`; its page adds `total`. `GET /threat-models/{id}/threats/groups?by=status|category|origin|currentLevel|inherentLevel|treatment|owner` counts the matches per group (`{by, total, groups: [{key, label, count}]}`). A `target` that is not a component or flow of the threat model is `404`; `offset` with `cursor` is `400`. The other threat model collections (zones, components, assets, flows, baselines, evidence) return plain arrays. An item path whose item belongs to another threat model returns `404`. Link lists in an input (`assetIds`, `targets`, `controlIds`, …) replace the stored links as a whole; ids outside the threat model return `422`.
- Evidence (`/controls/{id}/evidence`, `/security-tests/{id}/results/{rid}/evidence`, `DELETE /evidence/{id}`) holds references only. Setting a control to `verified` without evidence returns `422`; deleting the last evidence of a verified control sets it to `implemented`. Baselines (`/baselines`, `/baselines/{id}`, `/baselines/{id}/compare`) are immutable; a duplicate name returns `409`, more than 50 per threat model `422`. Accepting a threat needs `acceptedBy`, `acceptanceRationale` and `acceptanceExpires` (after today, at most 3 years ahead), otherwise `422`.
- AI proposals of a threat model are addressed under it (`/threat-models/{id}/ai/proposals[/{pid}[/accept|/reject]]`); a request needs a configured provider (`503`) and `aiEnabled` on the threat model (`409`), is rate limited (`429`), runs as a job (`202`, poll `/jobs/{id}`) and with `previewContext` returns the context instead (`200`). Accepting validates against the current state and returns `422` with the proposal left pending. Read DTOs of AI-created entities carry `origin: ai` and `source` (the model id).
- Computed fields (a flow's `crossing`, `warnings`, a threat's scores, levels, `flags` and `testCaseIds`, a security test's `stale`, `lastResult` and `convertedToTestCaseId`) are derived on every read and ignored on input.
- Threats and feature test cases are linked from the test case side (`threatIds` on `TestCaseInput`; a threat of another project is `422`). `POST /threat-models/{id}/security-tests/{sid}/convert` with `{featureId, modelId?}` copies a security test into a new manual test case of that feature, linked to its threats (and, with `modelId`, assigned to that model's initial state), and sets the security test obsolete (`201`; already converted `409`; a feature of another project `422`).

## Issue tracker

A project may have one tracker connection (`/projects/{projectId}/tracker`, Editor role to change): `jira-cloud` (account e-mail and API token, REST v3), `jira-server` (Jira Data Center, personal access token as bearer, REST v2) or `azure-devops` (personal access token sent as the basic-auth password with an empty user name, API 7.1). The token is sealed with `TM_SECRET_KEY` and never returned or logged; `hasSecret` says it is stored. See [ADR 0048](../adr/0048-issue-tracker-tickets.md).

- **Tickets:** `POST …/tracker/tickets` with `{kind: threat|control, targetId}` creates a work item titled `THR-n: title` or `CTL-n: name` (description from the scenario, objective and consequences, or description and acceptance criteria) and stores its key, link and status. One ticket per threat or control (`409`). The id is checked against the caller's tenant and the project's threat model (`404`).
- **Status:** `POST …/tracker/sync` and a server job every ten minutes read each ticket again. Jira is done by its status category (or `doneStates`), Azure DevOps by state name (`doneStates`, default Done, Closed, Resolved, Removed). A done ticket sets a `planned` control to `implemented`; `verified` still needs evidence, and threats and ratings never change.
- **Inbound webhook:** `POST /tracker-hooks/{projectId}/{token}` (no JWT; the token, shown once on create and by `rotate-hook`, is stored as a hash) lets Jira or an Azure DevOps service hook trigger a read of the named ticket. The payload is not trusted for the status.
- **SSRF:** as for webhooks, `baseUrl` must be `https` and resolve to public addresses only (`422`); the connection goes to the address that was checked, redirects are not followed, no proxy is used. `TM_WEBHOOK_ALLOW_PRIVATE=true` lifts it for development, which is also how an on-premises Jira Data Center or Azure DevOps Server on a private address is reached.

## Webhooks

A project may have up to 10 webhooks (`/projects/{projectId}/webhooks`, Editor role to change). Each has a name, an `https` URL, the events it subscribes to and `enabled`. The signing secret (`whsec_…`) is returned once, by create and by `rotate-secret`, and never read back.

- **Events:** `testCases.generated` (`modelId`, `criterion`, `count`; only when saved), `results.imported` (`runId`, `recorded`, `duplicates`, `unmatched`, `ambiguous`; not for a dry run) `proposal.decided` (`proposalId`, `decision`, `kind`) and `reminder.due` (`expiringAcceptances`, `overdueActions`; at most once a day per project, only when something is due). A delivery is `{id, event, createdAt, projectId, data}`: ids and counts, never names, steps or other model text. `POST …/test` queues a `ping`.
- **Request:** `POST` of that JSON with `X-TM-Event`, `X-TM-Delivery` and `X-TM-Signature: t=<unix seconds>,v1=<hex>`, where `v1` is HMAC-SHA256 over `"<t>.<raw body>"` keyed with the secret. A receiver should recompute it and reject a `t` that is far from its clock.
- **Delivery:** queued in the request that causes the event and sent by a worker, so a slow receiver never delays a request. A `2xx` is success; anything else, a timeout (5 s) or a refused connection is retried after 1 min, 5 min, 30 min and 2 h, then given up (`failed`). Deliveries are kept 30 days.
- **SSRF:** the URL must be `https`, carry no credentials and resolve only to public addresses; loopback, private, link-local (cloud metadata), carrier-grade NAT, multicast, unspecified and reserved ranges, and IPv4-mapped or translated forms of them, are refused with `422` when saved and again for every delivery. The connection goes to the address that was checked, redirects are not followed, no proxy is used. `TM_WEBHOOK_ALLOW_PRIVATE=true` lifts the restriction for development. See [ADR 0028](../adr/0028-signed-webhooks.md).

## Requirements

- `POST /requirement-catalogs` with `{starter: owasp-asvs|pci-dss|iso-27001|iec-62443|owasp-top10}` or `{name, standard?, kind?, version?, csv}`; `POST …/{id}/import` with `{csv}` adds or updates by reference. CSV header `ref,text,level,componentTypes` (types separated by `;`). Bad input is `422`.
- `GET/PUT /threat-models/{id}/requirements[/{item}]`: status, note and links to threats and controls of that threat model; an item or link of another tenant or threat model is `404`. `covered` is true when a linked control is `verified`.
- `GET …/requirements/report`: per catalogue totals, covered, per status and the gaps.

## Use cases

- `GET/POST /threat-models/{id}/use-cases`, `GET/PUT/DELETE …/{item}`: `{name, actor?, steps[{text, componentId?, flowId?}], assetIds}`; 1 to 50 steps. A component, flow or asset of another threat model is `404`.
- `GET …/{item}/misuse`: per step the threats on its component or flow, the flows used and the steps without a threat (`unreviewed`). Computed on read.
- `POST …/derive`: drafts from feature scenarios; nothing is saved.

## Control patterns

- `GET /control-patterns`: the built-in patterns.
- `GET /threat-models/{id}/components/{item}/pattern-suggestions`: per pattern the open threats it could cover on the component, and the pattern's control there if any. Computed on read.
- `POST …/pattern-suggestions/accept` with `{patternKey, threatId}`: links the threat to the pattern's control on the component, creating it as `planned` the first time (`{controlId, created}`). Ratings and statuses never change. A threat of another threat model or one that does not target the component is `404`, an unknown pattern `422`.
- `GET /threat-models/{id}/pattern-controls`: the controls created from a pattern and their components (the diagram marker).

## Architecture tasks

- `GET /threat-models/{id}/tasks`: `{rulesetVersion, open, done, dismissed, tasks[{ruleId, componentId, title, hint, status, reason?}]}`, computed on read.
- `PUT /threat-models/{id}/tasks/{rule}/{component}` with `{reason}` dismisses a task (`204`); `DELETE` takes it back. An unknown rule or a component of another threat model is `404`.
- `GET /component-types?q=`: the palette `[{type, label, layer, examples}]`; `q` matches type, label, layer or an example.

## Imports

- `POST /threat-models/{id}/imports/preview` with `{format: tm7|json|csv, content}`: `{proposal: {zones, components, flows}, warnings[]}`. Nothing is saved. Existing names are left out; a source over 2 MiB is `413`, an unreadable one or a DOCTYPE `422`.
- Flows carry `protocol`, `port`, `protocolVersion`, `encrypted` and `authentication` when the source states them: `.tm7` reads the protocol, port, authentication and encryption properties of a data flow; CSV has the columns `port`, `protocolVersion`, `encrypted` and `authentication`; Terraform, CloudFormation and Bicep read inbound security group, network security group and firewall rules, load balancer listeners and gateways into component `services[]` and flow protocols, guessing the protocol from the default port (a warning says so). A bad `port` or `encrypted` value in CSV is `422`.
- `POST …/imports/accept` with the proposal: creates it in one transaction and returns `{zones, components, flows}`. It is validated again; a taken name is `409`.
- `format` is `tm7`, `json`, `csv`, `terraform`, `cloudformation` (JSON or YAML) or `bicep`. Infrastructure code gives zones for networks, components for architecture resources and `depends-on` flows where one resource names another; other resources are skipped with a warning (ADR 0059).
- CSV header: `kind,name,type,zone,source,target,label,protocol,internetFacing,trust` with `kind` zone, component or flow.

## Drift

- `POST /threat-models/{id}/drift` with the import source `{format, content}`: `{comparedAt, sourceFormat, added, removed, changed, findings[{change, kind, name, detail?}]}`. A matched flow or component whose protocol, port, version, encryption, authentication or service differs from what the source states is `changed`, with the difference in `detail` (`protocol HTTPS → HTTP`); what the source does not state is not compared. Stores the findings; changes nothing else.
- `GET /threat-models/{id}/drift`: the last comparison, `404` when there is none.

## Templates

- `GET /threat-model-templates`, `GET|DELETE /threat-model-templates/{id}`: templates of the tenant `{id, name, description?, zones, components, flows, controls, createdAt}`.
- `POST /threat-model-templates` with `{name, description?, threatModelId}`: saves zones, components, flows and controls (no threats, ratings or links). A taken name is `409`, a model of another tenant `404`.
- `POST /threat-models/{id}/templates/{templateId}/instantiate`: adds the template by name, controls as `planned`; returns `{zones, components, flows, controls}`; a taken name is `409` and nothing is created.
- Component type `linked-threat-model` with `linkedThreatModelId` (same tenant, not itself, else `404`).
- `GET /threat-models/{id}/linked-summaries`: `[{componentId, threatModelId, name, openByLevel, changedSinceLinked}]`.

## Management

- `GET /threat-models/{id}/management`: `{openByLevel, topRisks[ThreatRef], trend[{label, baselineId?, at, openByLevel}], debt{active, expiring, expired}}`. The trend is the last 12 baselines, then "Now".
- `GET /threat-models/{id}/gate?level=low|moderate|high|critical&blockCleartextCrossings=true` (default level `high`; the cleartext check is off by default): `{pass, threshold, blocking[ThreatRef], cleartextCrossings[{id, name, protocol?}], unassessed}`; always `200`, the pipeline reads `pass`; a bad level is `400`. With the check on, a flow that crosses a trust boundary in cleartext also fails the gate.
- `GET /threat-models/{id}/security-debt`: accepted threats with their lapse date `[{…ThreatRef, acceptanceExpires, acceptedBy, rationale, state: active|expiring|expired}]`.

## Attack trees

- A threat has optional `parentId` (the goal it is a way to reach: a threat of the same model, not itself or one of its steps; otherwise `422`) and `childOperator` (`and` | `or`, default `or`). Deleting a goal makes its steps goals of their own.
- `GET /threat-models/{id}/attack-trees`: `{trees[AttackTreeNode], standalone}`; a node has `{id, displayId, title, status, level?, likelihood?, operator, rolledUpLikelihood?, partial, children[]}`. The roll-up is highest step for `or`, lowest for `and`, display only.

## Protocols and services

- `GET /protocols`: `{version, protocols[{key, name, defaultPort, layer, encrypts, authenticates, admin}]}`, the same for every tenant. Keys are never reused.
- A flow has `protocol` (a catalogue key or `custom`), `protocolText` (the text of a `custom` one), `port` (1 to 65535), `protocolVersion` and `targetServiceId`. Free text sent as `protocol` is matched to the catalogue (case-insensitive, port and spaces ignored), otherwise it becomes `custom` with that text; values stored before the catalogue are matched the same way when read. A flow whose catalogue protocol contradicts `encrypted` carries the warning `PROTOCOL_CLEARTEXT_MARKED_ENCRYPTED` or `PROTOCOL_ENCRYPTED_MARKED_CLEARTEXT`; `encrypted` is never set automatically.
- `GET|POST /threat-models/{id}/services`, `GET|PUT|DELETE …/services/{item}`: a service `{componentId, name, protocol, protocolText, port, exposure: internal|partner|internet|management, authentication, purpose: business|admin|health|debug}`; a name is unique per component (`409`); `componentId` and a flow's `targetServiceId` must belong to this threat model and (for a flow) to its target component, otherwise `422`. Deleting a service clears `targetServiceId` on its flows.
- A component with services has a read-only, derived `internetFacing` (true when a service is exposed to the `internet`); a component without services keeps its stored flag.
- `GET /threat-models/{id}/attack-surface`: `{entries[{serviceId, name, componentId, component, protocol, protocolText, port, exposure, purpose, authentication, unauthenticated, flag?}], byExposure, flagged}`, most exposed first. `flag` is `admin-or-debug-service-exposed` for an admin or debug service reachable from the internet or a partner. Read only.

## Releases

- A baseline takes an optional `releaseLabel` (1 to 80 characters) in `POST …/baselines`; the baseline returns it. The newest baseline with a label is the last release.
- `GET /threat-models/{id}/release-summary`: `{release, comparison}`, the baseline and its comparison with the live model (added, removed, changed threats and controls); both null when no baseline has a label.
- `GET /threat-models/{id}/changes?since=<RFC 3339>`: `{since, items[{kind, id, displayId?, name, change: added|updated, at}], truncated}` for threats, controls, components, flows, zones and assets; default `since` is the last release baseline, else everything. At most 200 items, newest first. There is no author.

## Comments

- `GET /threat-models/{id}/comments?targetKind=&targetId=&resolved=`: comments oldest first; `targetKind` (`threat`, `control`, `component`, `flow`) and `targetId` go together.
- `POST …/comments` with `{targetKind, targetId, body, assignee?}`: the item must be in this threat model (`404`); at most 200 comments per item.
- `PATCH …/comments/{commentId}` with `{body?, assignee?, resolved?}`: only the author changes the text (`403`); anyone who may write assigns, resolves or reopens; `assignee: null` clears it.
- `DELETE …/comments/{commentId}`: author only. A comment is deleted with its item.
