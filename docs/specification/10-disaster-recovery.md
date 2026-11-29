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
| IT service | IT service | What is recovered; owns everything below; carries the tenant |
| Element | component / microservice | Part of an IT service with its own RTO/RPO |
| Disruption | scenario | Something that can take the service down (cyber attack, power outage…) |
| Runbook | runbook | Ordered recovery steps, optionally for one disruption |
| Recovery run | recovery run | A declared incident that works through a copy of a runbook |
| DR test | DR test | A planned or executed exercise with measured RTO/RPO |
| Action item | action item | A follow-up with owner and due date |

## Tenancy

An IT service belongs to the tenant of the caller who created it (`dr_services.tenant_id`);
everything else hangs off an IT service. The tenant guard resolves the service id in the
path; ids that arrive in a body (`disruptionId`, `elementId`, `runbookId`) are checked with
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
- Limits: 200 IT services per tenant, 500 items per kind per service (100 runbooks, 200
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

Menu *Disaster recovery* with entries: Cockpit, IT services, Disruptions, Runbooks,
Recovery runs, DR tests, Action items. The item pages share one layout: pick an IT service,
list, create/edit in a modal, delete with confirmation. The run page is a checklist of the
steps with the transitions above.

## Out of scope (follow-ups)

BIA, dependency map and restore order, guided authoring workflow with gates, handbook
export, compliance mapping, strategies, MCP tools, AI suggestions, evidence files.
