---
title: Implementing the disaster recovery guide
type: guide
status: active
tags: [guide, implementation, disaster-recovery, agents]
description: For implementers and agents - how the guide and the disaster recovery area are built, where each piece lives, the rules to keep, and how to extend them.
related: [README.md, standards-reference.md, ../specification/10-disaster-recovery.md, ../specification/06-ui.md, ../adr/0033-project-is-the-it-service.md]
---

# Implementing the disaster recovery guide

Read [standards-reference.md](standards-reference.md) for *what* to build and the specification
([10-disaster-recovery.md](../specification/10-disaster-recovery.md)) for *how it behaves*. This file says
where things live and what not to break.

## The model in one paragraph

**A project is an IT service** (ADR 0033). Below a project in the tree sit its models, its threat model
and its **Disaster recovery** node with the pages: Guide, Business impact, Elements, Dependencies,
Diagram, Disruptions, Strategies, Runbooks, Roles, Communication rules, DR tests, Action items, Analysis,
Plan, Recovery runs. The guide walks through the stages; each stage is a route:
`/disaster-recovery/:projectId/guide/<stage>`. Tenancy is the project's.

## Where things live

| What | Where |
| --- | --- |
| Item shapes, validation, run state machine, readiness | `backend/crates/domain/src/dr.rs` |
| Dependency analysis, strategy check, compliance, catalog, handbook, approval gate | `backend/crates/domain/src/dr_plan.rs` |
| Queries (always by project id) | `backend/crates/storage/src/dr.rs`, migrations `0020`–`0023` |
| Handlers and routes (`/projects/{id}/dr/…`) | `backend/crates/api/src/handlers/dr.rs`, `api/src/lib.rs` |
| Tenant guard rule for `dr` paths | `backend/crates/api/src/tenant_guard.rs` |
| Contract | `docs/specification/openapi-dr.yaml` (not `openapi.yaml`, AGENTS.md rule 6) |
| Stage definitions and completion logic | `frontend/src/features/disaster-recovery/state/dr-guide.ts` |
| Field definitions of every kind | `…/state/dr-config.ts` |
| Routes, tree page list | `…/dr.routes.ts` (`DR_PAGES`) |
| Generic list and form | `…/components/dr-items-list.ts`, `dr-form-dialog.ts` |
| Pages | `…/pages/` (guide, BIA, diagram, analysis, plan, runs, shell; the readiness of all projects is on the Explorer page) |
| Tree node | `frontend/src/features/explorer/components/explorer-tree/` |
| Nav groups | `frontend/src/core/layout/sidenav/` |

## The AI assistant

Each stage can ask the provider for drafts (the IT service stage proposes the objectives as a `profile`) ([ADR 0034](../adr/0034-dr-assistant.md),
[07-ai-integration.md](../specification/07-ai-integration.md#disaster-recovery-assistant)). The knowledge
the model gets is `backend/crates/ai/prompts/dr-system.v1.md`, a condensed copy of
[standards-reference.md](standards-reference.md) ("what good looks like, per stage"). **When you change one,
change the other** and bump `DR_PROMPT_VERSION`. Code: `backend/crates/ai/src/dr.rs` (context, prompt,
validation), `api/src/handlers/dr.rs::assistant`, UI `components/dr-assistant.ts`.
Rules: drafts are never stored by the request; they are validated as the item they would become; a draft
that decides (decision, approval, result, people) or refers to an id is refused; accepting goes through
the normal item route.

## Add a guide stage

1. Add the stage to `STAGES` in `dr-guide.ts` with `intro`, at least three `questions`, the `kinds` it
   edits, an optional `link` to a bigger page (`page` is a route key under the project), and a `state`
   function over `Facts`. Add the counts it needs to `Facts` and `factsOf`.
2. Cover the state function in `dr-guide.spec.ts` (open, started, done).
3. Add the stage to `kinds_of_stage` (`ai/src/dr.rs`) and `AI_KINDS` (`dr-config.ts`) if it can propose items, and to the prompt's stage list.
4. Add the standard reference to [standards-reference.md](standards-reference.md) and, when it is a new
   requirement, to `compliance()` in `dr_plan.rs` (keep the count test in step).
5. Update the stage list in `docs/specification/10-disaster-recovery.md` and `06-ui.md`.

## Add an item kind

1. Domain: a struct with `#[serde(deny_unknown_fields, rename_all = "camelCase")]`, `validate`, an
   `ItemKind` variant (`as_str`, `parse`, `from_path`, `entity`, `max_per_service`) and an arm in
   `normalize` returning the **references** to other items.
2. Migration: extend the `dr_items_kind_check` constraint (and a down migration).
3. Frontend: an entry in `KINDS` (`dr-config.ts`), the `ItemKind` union in `dr-api.ts`, a route and a
   `DR_PAGES` entry if it should be in the tree.
4. Tests: a validation test, a cross-tenant test for every id in the body, the contract file.

## Rules that must hold (security)

- **Tenant checks always.** The guard checks the project id in the path. Every other id (a body id such as
  `disruptionId`, `elementId`, `runbookId`, `targetElementId`) goes through `tenant_guard::require_tenant`
  with `TenantScope::DrItem` **and** is checked against the same project (`dr_item_exists`). Add a
  cross-tenant test per new id (AGENTS.md rule 10).
- Items are stored as the **normalised struct**, never the raw body. Unknown fields are rejected; texts have
  maximum lengths; NUL characters are rejected (jsonb).
- Caps per kind keep a project bounded (`max_per_service`); heavy kinds are capped lower.
- Server-written kinds (runs, plan versions) cannot be written through the generic routes.
- **Never log plan contents**; the audit trail records who, what kind, which id, when.
- **Plans reference secrets, they do not contain them**: forms say so, and no field is a secret.
- Handbook text is `text/markdown` with `nosniff`, and the UI shows it as plain text, never as HTML.

## UI rules (DESIGN.md and UX_AGENT.md apply)

Use the `ux` agent for UI work and reviews ([UX_AGENT.md](../../UX_AGENT.md)): loading, empty, error and
populated states, validation per field, focus management, verb-object labels, sentence case.


Angular Material components and tokens only; both colour schemas; status is a pill with text, never colour alone; one
primary button per view (embedded lists use secondary *New …* buttons); the project tree and the grouped
nav bar are the navigation, so a page does not carry its own project picker; every stage and page is a
route so it can be linked and the back button works.

## Traps

- `Facts` are counts from the lists, so a stage re-counts after every change (`(changed)` output of the
  list component); do not cache them.
- The guide opens on the first stage that is not done **only when the URL has no stage**.
- A project has a plan only when one was created (ADR 0044): `POST /projects/{id}/dr` makes the `dr_services` row at
  the defaults (version 1), `DELETE` removes it with everything below. Without a row `GET`, `PATCH`, the items and
  the analyses are 404 and the cockpit leaves the project out; writing never creates the row. The tree shows the DR row
  only for projects in the cockpit.
- `PATCH /projects/{id}/dr` edits owner, criticality and objectives only. Name and description belong to the
  project.
- Dragging in the diagram saves positions after a short delay; do not save on every pointer move.

## Verify

`cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test` (set `TM_TEST_PG_URL` when
there is no Docker), `ng lint`, `ng test`, `ng build`, and look at the pages in dark and light.
