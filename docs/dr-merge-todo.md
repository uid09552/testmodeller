---
title: Disaster recovery merge, to-do list
type: plan
status: active
tags: [disaster-recovery, merge, todo]
related: [specification/10-disaster-recovery.md, adr/0032-disaster-recovery-module.md]
---

# Disaster recovery merge: to-do list

Brings the functions of **dra-plan** (workflow-driven DR planning and recovery
execution) into TestModeller as a *Disaster recovery* menu with sub-entries.
Work is done step by step; a step is ticked when it is implemented **and**
verified. See [ADR 0032](adr/0032-disaster-recovery-module.md) for the design.

## Investigation: dra-plan features and what is merged

| dra-plan feature | Merged here | Notes |
| --- | --- | --- |
| IT service + components, RTO/RPO/MTPD, integrity rules | Step 3–5 | `dr_services`, `dr_components`; RTO(component) ≤ RTO(service) ≤ MTPD |
| Scenarios, likelihood × impact, DR decision | Step 3–5 | `dr_scenarios`, risk score |
| Runbooks with steps | Step 3–5 | `dr_runbooks`, steps validated in the domain layer |
| Recovery runs (declare, step transitions, close, lessons learned) | Step 3–5 | immutable runbook snapshot, state machine |
| DR tests and exercises, measured RTO/RPO | Step 3–5 | `dr_tests` |
| Action items / findings | Step 3–5 | `dr_action_items` |
| Readiness cockpit | Step 3–5 | computed, tenant-wide and per service |
| Audit log | Step 3–5 | who/what/when, never plan contents |
| Multi-tenancy | Step 2–5 | tenant on `dr_services`, tenant guard scope, cross-tenant tests |
| Guided 15-step authoring workflow, BIA, dependency map, mind map, risk matrix, strategies, compliance mapping, plan handbook export, catalog, AI suggestions, MCP tools | **Not merged** | Follow-ups, listed at the end |

## Steps

- [x] **0. Investigate** both repositories, write this list.
- [x] **1. Spec first:** `docs/specification/10-disaster-recovery.md`, API contract
      `docs/specification/openapi-dr.yaml` (separate file: `openapi.yaml` and
      `05-api.md` are not touched without approval, AGENTS.md rule 6),
      glossary terms, ADR 0032.
- [x] **2. Tenancy and schema:** migration `0020_disaster_recovery.sql`, tenant on
      the service row, `TenantScope::DrService`, tenant guard accepts
      `/dr/services/{id}/…` and treats later ids as items of the service.
- [x] **3. Domain:** `tm_domain::dr`: enums, validation, integrity rules, run
      state machine, readiness score. Pure unit tests.
- [x] **4. Storage:** `tm_storage::dr`: every item query is scoped by
      `service_id`; list is filtered by tenant; audit rows; optimistic versions.
- [x] **5. API:** handlers and routes under `/dr`, input limits, role by HTTP
      method, audit on mutations; integration tests incl. cross-tenant tests
      for every id that is not in the path (scenario id in test bodies, runbook
      id in run bodies).
- [x] **6. Frontend API client and navigation:** `core/api/dr-api.ts`, menu item
      *Disaster recovery* with sub-entries (Cockpit, Services, Scenarios,
      Runbooks, Recovery runs, Tests, Action items).
- [x] **7. Frontend pages** (Angular Material components, tokens only, light and dark):
      cockpit, services, generic item pages, recovery run execution.
- [x] **8. Quality gates:** `cargo fmt`, `cargo clippy -D warnings`, `cargo test`
      (domain + DB-backed), `ng lint`, `ng test`, `ng build`, DESIGN.md checklist.
- [x] **9. Security review** of the change (tenancy, input limits, injection,
      audit, no secrets/plan contents in logs).
- [x] **10. Docs and pull request:** README/ADR index, dra-plan marked as merged,
      PR opened.

## Follow-ups (not in this change)

BIA, dependency map and restore order, scenario mind map, recovery strategies,
15-step guided workflow with gates, plan handbook generation (Markdown/PDF),
compliance mapping (NIST SP 800-34, BSI 200-4), MCP tools, AI suggestions,
evidence attachments, notification delivery.

## Round 2: remaining dra-plan features (dra-plan is being deleted)

- [x] **11. Domain:** new item kinds (business impacts, dependencies, strategies, roles,
      communication rules), dependency analysis (restore order, single points of failure, RTO
      conflicts), strategy gap check, disruption catalog, compliance mapping, handbook, plan version.
- [x] **12. Storage + API:** migration 0021, analysis endpoints, handbook, plan versions with a gate,
      tests incl. cross-tenant for every new body id.
- [x] **13. Frontend:** pages and menu entries for the new kinds, analysis views, plan versions.
- [x] **14. dra-plan knowledge docs** copied into `docs/disaster-recovery/` (standards mapping,
      workflows, domain model, scenario catalog, feature notes).
- [x] **15. Gates, security review of round 2, push to the PR.**

## Round 3: guided workflow, service listing, BIA matrix, deployment diagram

- [x] **16. Backend:** `diagram` item kind (node positions, one per service, validated and capped), test.
- [x] **17. Refactor:** the items table and its form flow become a reusable component (page and guide share it).
- [x] **18. Guided workflow page:** stage stepper (service, BIA, elements and dependencies, disruptions,
      strategies, runbooks, people and communication, tests and plan), readiness header, guiding
      questions, completion from data, embedded forms, back/next.
- [x] **19. IT service creation and listing:** readiness per service, open guide, creation leads into the guide.
- [x] **20. BIA page:** process by time-window matrix, suggested MTPD, embedded impact list.
- [x] **21. Deployment diagram:** SVG canvas, drag nodes, palette to add elements, drag from a handle to
      connect, select and edit/delete, restore-order badges, single points of failure and RTO conflicts
      marked by text and pattern, positions saved; keyboard operable.
- [x] **22. Gates, screenshots, docs, push.**

## Round 4: the project is the IT service

- [x] **23. Spec:** ADR 0033 (a project is an IT service), glossary, spec 10 and 06 updated.
- [x] **24. Backend:** migration 0023 (DR profile shares the project's id, no own tenant or name),
      API under `/projects/{id}/dr/…`, guard rule, no separate service create/list/delete, tests.
- [x] **25. Frontend routes and tree:** `/disaster-recovery/:projectId/<page>`, one route per guide
      stage, Disaster recovery node with its pages below each project in the tree, pages take the
      project from the route (no service picker), cockpit lists projects.
- [x] **26. Menu:** grouped nav (Workspace, Testing, Security, Resilience, AI) with clear separation.
- [x] **27. Agent knowledge:** OKF bundle for DR with NIST SP 800-34 and BSI 200-4 guidance for the guide,
      a `disaster-recovery` skill, a DR agent, AGENTS.md and instructions updated.
- [x] **28. Gates, screenshots, push.**

## Round 5: the in-app AI assistant

- [x] **29. AI crate:** `dr` module: prompt with NIST/BSI knowledge, bounded context, validation as the item it
      would become, decisions and ids refused, one retry; unit tests.
- [x] **30. API:** `POST /projects/{id}/dr/assistant` (stateless, rate limited, tenant-guarded), HTTP tests with
      the stub provider incl. cross-tenant and "nothing stored".
- [x] **31. UI:** assistant panel per guide stage with proposal cards (Accept creates through the normal route).
- [x] **32. Docs:** spec 07, ADR 0034, contract, OKF guide, skill, agents; gates; push.

## Round 6: UX review, docs and agents

- [x] **33. UX agents** (`UX_AGENT.md`, Copilot and Claude agents, skills) and a review of the guide page (issue 60, fixes in PR 61).
- [x] **34. Docs:** README, documentation home, overview, domain model, requirements FR-100 to FR-116, architecture
      overview, user management note, new user guide `docs/guides/disaster-recovery-guide.md`.
- [x] **35. Knowledge and agents:** OKF bundle README and log, skill, `dr-planner` agent, AGENTS.md, CLAUDE.md, Copilot instructions.

## Security review (step 9)

| Area | Result |
| --- | --- |
| Tenant isolation | Tenant on `dr_services`; list/create/cockpit use the caller's tenant only; `/dr/services/{id}/…` runs through the guard; every item query carries `service_id`. Cross-tenant tests: all path forms, body ids (`disruptionId` in runbook and test, `runbookId` on declare), an item id of another tenant through one's own service. Found and fixed during review: nothing leaked, but unbounded runbook storage and cockpit memory (see below). |
| Authorization | Role by HTTP method (guard), so declare, transition, close and every write need `Editor`. |
| Input | `deny_unknown_fields` on every kind, length/range limits, NUL rejected (jsonb), enums, step count; stored value is the normalised struct, never the raw body. |
| Injection | Parameterised queries only; the only formatted SQL is a fixed column list and a fixed `ORDER BY`. |
| Resource use | Caps: 200 services per tenant, 500 items per kind (100 runbooks, 200 runs); creation serialised under a lock so caps hold; the cockpit query drops runbook steps and is limited to 20 000 rows. |
| Concurrency | Services and runs use optimistic versions (`If-Match`, 412 on a stale write). Service/element objective check is not atomic with a concurrent element write (accepted, objectives are advisory). |
| Audit and logs | Who/what/which id/when, no content; the trail outlives the service; a failed audit write is logged and does not undo the change (accepted trade-off, same as the rest of the app's best-effort side effects). |
| Frontend | Text rendered by Angular interpolation (escaped); no `innerHTML`; no tokens handled; destructive actions confirm. |
| Round 2 | `plan-versions` ignores the body, so frozen content cannot be forged (test); handbook is `text/markdown` + `nosniff`, table cells escape `|` and newlines, UI renders it as text; analysis endpoints are read-only and tenant-guarded (cross-tenant test for each); every new body id (dependency element ids, strategy disruption/element ids) goes through `require_tenant` with a test; contact fields are references, never secrets (documented in the form and spec); plan versions capped at 50 and the handbook is built from stored, validated data only. |
| Round 3 | The `diagram` document is validated like every kind (bounded coordinates and count, unknown fields rejected, one per service, test); the canvas only calls the item API, so every rule and tenant check applies to drag, connect and delete; the diagram and guide render user text through Angular interpolation and SVG `<text>` (no `innerHTML`); the BIA "Use as MTPD" goes through the service PATCH with its version and the RTO ≤ MTPD rule. |
| Round 4 | The IT service is the project, so tenancy is `projects.tenant_id` alone (no second tenant column to drift); the guard resolves the project id and treats ids after `dr` as items (unit test); items are still queried by project id and body ids still go through `require_tenant` + same-project check (all cross-tenant tests ported to the new paths); name and description cannot be set through the profile (PATCH rejects them, test); the profile row is created on first write, and reads of a project without one return defaults without writing; migration keeps earlier standalone services as projects with the same id. |
| Round 5 | The assistant stores nothing (no proposal table, no job); drafts are normalised by the same domain code as manual input and refused when they decide anything or refer to an id; accepting uses the normal item route (tenant checks, caps, audit); the request is tenant-guarded, Editor-only, rate limited and concurrency capped; the prompt treats plan text as untrusted data with delimiters that cannot be closed, forbids secrets, and logs carry sizes and outcome only; a cross-tenant request never reaches the provider (test). |
| Not covered | No rate limiting (same as the rest of the API), no MCP tools (so nothing new on `/mcp`). |
