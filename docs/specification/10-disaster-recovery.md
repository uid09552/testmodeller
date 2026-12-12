---
title: Disaster recovery
type: specification
status: draft
tags: [disaster-recovery, dr, multi-tenancy, runbook]
related: [01-glossary.md, 08-usermanagement.md, openapi-dr.yaml, ../adr/0032-disaster-recovery-module.md, ../dr-merge-todo.md]
---

# Disaster recovery

The *Disaster recovery* area (merged from the dra-plan project) lets a tenant plan
the recovery of its IT services and run a recovery. It sits beside the test hierarchy
(Project > Component > Feature > Model) and does not use it. The contract is
[openapi-dr.yaml](openapi-dr.yaml); the decision is
[ADR 0032](../adr/0032-disaster-recovery-module.md).

## Terminology

The word "scenario" is reserved for a feature's `scenarioDescription` and "component"
for the test hierarchy, so this area uses its own words:

| Here | dra-plan | Meaning |
| --- | --- | --- |
| IT service | IT service | A project (ADR 0033): what is recovered; owns everything below |
| Disaster recovery plan | - | What a project has once someone creates it (ADR 0044); a new project has none |
| Element | component / microservice | Part of an IT service with its own RTO/RPO |
| Disruption | scenario | Something that can take the service down (cyber attack, power outage…) |
| Runbook | runbook | Ordered recovery steps, optionally for one disruption |
| Recovery run | recovery run | A declared incident that works through a copy of a runbook |
| DR test | DR test | A planned or executed exercise with measured RTO/RPO |
| Action item | action item | A follow-up with owner and due date |
| Business impact | BIA impact rating | Damage of an outage per business process, category and time window |
| Dependency | dependency | An element depends on another element or an outside party |
| Strategy | recovery strategy | How disruptions are met, with estimated RTO/RPO |
| Role, communication rule | role assignment, communication rule | Who does what, who is told what (documentation only) |
| Plan version | plan version | An approved, frozen handbook |

## The plan of a project (ADR 0044)

A project has no disaster recovery plan until one is **created**, like its threat model. `POST /projects/{id}/dr` makes it at the
defaults (version 1; 409 if there is one); `DELETE /projects/{id}/dr` deletes it with everything in it (elements,
dependencies, runbooks, runs, tests, plan versions), the project stays and the audit trail keeps an entry. Without a plan,
`GET` and `PATCH` of `/projects/{id}/dr`, the item routes and the analyses answer 404; writing never creates one. `GET /dr/cockpit`
lists only the projects that have a plan. Both are Editor actions.

## Tenancy

An IT service is a project (ADR 0033) and belongs to its tenant (`projects.tenant_id`); everything else
hangs off it under `/projects/{id}/dr/…`. The tenant guard resolves the project id in the path; ids that arrive in a body (`disruptionId`, `elementId`, `runbookId`) are checked with
`tenant_guard::require_tenant` in the handler and by storage against the same service.
Another tenant's id answers `404`. Roles follow the HTTP method (`User` reads, `Editor`
writes), see [08-usermanagement.md](08-usermanagement.md).

## Rules

- Objectives are minutes. `rto ≤ mtpd` on a service; an element's `rto` ≤ the service's
  `rto` and its `rpo` ≤ the service's `rpo`. A change that would break this is `422`,
  including lowering a service objective below an existing element.
- Likelihood and impact are 1–4; the risk score is their product.
- A DR test with status `completed` has `executedOn` and a `result`; a `planned` one has
  no result. Measured RTO/RPO need a completed test.
- A runbook has at most 200 steps; step ids are assigned by the server.
- Limits: 500 items per kind per service (100 runbooks, 200
  recovery runs, because they carry steps), text fields have
  maximum lengths (see the contract). Over a limit answers `422`.

## Recovery run

Declaring a run copies the runbook's steps (a snapshot, so later runbook edits do not
change a running recovery). Step states:

```mermaid
stateDiagram-v2
  [*] --> pending
  pending --> in_progress
  pending --> skipped: note required
  in_progress --> done
  in_progress --> failed: note required
  failed --> in_progress: retry
  failed --> skipped: note required
  done --> [*]
  skipped --> [*]
```

Any step may be worked on in any order (during a disaster the plan may not fit). A closed
run accepts no further transitions. Closing sets the outcome `completed` when every step is
`done` or `skipped`, otherwise `aborted`, and stores the lessons learned. Every transition
records who and when (the caller's `sub`, for audit only).

## Readiness

Score 0–100 per service, computed, never stored: objectives set (20), every disruption
decided (20), approved runbook for each disruption that needs DR (20), a passed test in the
last 365 days for each such disruption (20), last completed test within the RTO target (10),
no overdue action items (10). A part with nothing to measure (for example no disruption) scores 0, so an
empty service is not "ready"; only the action item part always counts. The response lists the gaps by code. The cockpit shows the
score of every service of the tenant.

## Audit

Create, change and delete of services and items, run declare/transition/close are recorded
with actor, action, entity kind and id, and time. **Never** the content of a plan, and no
secrets: plans may reference credentials, they never contain them.

## UI

The *Disaster recovery* row below a project in the tree exists only when the project has a plan; a project without one offers *New disaster recovery plan* in its menu (and on the Explorer page), and the plan has *Delete* with a confirmation. The row opens the view, whose phase stepper and quick links list the pages; the Explorer page shows the readiness of
all projects (`GET /dr/cockpit`). See [06-ui.md](06-ui.md#disaster-recovery). The item pages share one layout: a table of the project's
items, create/edit in a modal, delete with confirmation. The run page is a checklist of the steps with the
transitions above.

## Analyses and the plan

All computed, never stored (contract: `openapi-dr.yaml`, tag `DrAnalysis`):

- **Dependency analysis.** Restore order (dependencies first; optional dependencies ignored),
  elements in a dependency circle (no order exists), single points of failure (a target that two
  or more elements depend on critically, or a critical outside dependency without its own DR plan)
  and RTO conflicts (a dependency's recovery time above the dependent element's).
- **Strategy check.** Estimated RTO/RPO against the objective of the strategy's element, else of
  the service: `meets`, `gap` (with the minutes) or `no_objective`.
- **Compliance.** 21 requirements of NIST SP 800-34 Rev. 1, BSI 200-4 and ISO 22301 (7 clauses), each `met`, `partial` or
  `open` from what the plan holds, with a pointer to where to work on it. A planning aid, not a
  certification.
- **Disruption catalog.** 21 common disruptions; suggestions are the ones the service has no
  disruption of the same name for. Adding one creates an *undecided* disruption.
- **Handbook.** The plan as Markdown (`text/markdown`, `nosniff`), built from the data only. Cell
  text is escaped; the UI shows it as plain text, never as HTML.
- **Plan versions.** Approving freezes the handbook as the next version. The gate needs RTO and RPO
  on the service and at least one approved runbook (409 otherwise). The request body is ignored:
  a version's content cannot be supplied by the client.

## Guide, BIA and diagram

- **Guide.** Eight stages (IT service, business impact, elements and dependencies, disruptions,
  strategies, runbooks, people and communication, test and plan) after dra-plan's seven. Each has
  an intro, questions, and the forms of its item kinds. A stage is *done* when the data says so
  (for example "every disruption that needs DR has a strategy"), *started* when part of it is
  there, otherwise *open*. The guide opens on the first stage that is not done and shows the
  readiness score and its first gap. Stage logic is client-side and pure (`dr-guide.ts`).
- **BIA matrix.** Business processes against outage durations (1 h, 4 h, 24 h, 3 d, 1 w); a cell
  is the worst rating of any kind of damage. The first duration that reaches *high* (3) is the
  tolerable outage of the process, the smallest over all processes the suggested MTPD, which can
  be applied to the IT service (the RTO ≤ MTPD rule still holds, 422 otherwise).
- **Diagram.** Elements and what they depend on, laid out in columns by how many things they rest
  on. Node positions are stored in one `diagram` document per service (validated: 0..20000,
  at most 1000 nodes, unknown fields rejected); nodes without a position are placed
  automatically. Dragging, connecting and adding all go through the normal item API, so the
  same rules and tenant checks apply.

## Evidence files (ADR 0080)

A run (or a step of it), a DR test and an action item can carry files: `GET/POST /projects/{id}/dr/evidence`,
`GET/DELETE …/evidence/{file}`, `GET …/evidence-package`. Upload needs `Editor`. The body is the file (at most 5 MiB:
png, jpg, gif, webp, pdf, txt, log, md, csv, json), whose content must match its extension; nothing a browser would run
is accepted. At most 25 files per item, 500 and 200 MiB per plan (`422`; `413` for a large file). A download is always
an attachment with `nosniff` and a sandboxing CSP, never rendered. `targetId` is checked with `require_tenant` and
against the same service. Upload, download, delete and export are audit entries (file id only). The package is a zip
with `manifest.csv` (SHA-256 per file). There is no virus scan. Not an MCP tool.

## MCP

An AI client with an Editor key reaches the plan through the `tm_dr_*` tools ([05-api.md](05-api.md#mcp-tools), [ADR 0045](../adr/0045-mcp-tools-for-tra-and-dr.md)): list plans, create a plan, read it with its readiness, change owner and objectives, list, create, change and delete items, run the analyses and read the handbook. Approving a plan version and declaring or moving a recovery run are not tools: they stay with a person.

## Out of scope (follow-ups)

See [disaster-recovery/README.md](../disaster-recovery/README.md): guided 15-step workflow with
gates, risk matrix and mind map views, validation chain, PDF/Word export, ISO
mappings, AI suggestions, notifications, importing dra-plan data.
