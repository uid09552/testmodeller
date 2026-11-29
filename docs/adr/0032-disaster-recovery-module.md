---
title: 0032. Disaster recovery module merged from dra-plan
type: adr
status: accepted
date: 2026-11-29
tags: [disaster-recovery, multi-tenancy, security, api]
related: [0005-jwt-auth-and-tenancy.md, ../specification/10-disaster-recovery.md, ../dr-merge-todo.md]
---

# 0032. Disaster recovery module merged from dra-plan

> The IT service as a separate entity and the `/dr/services/{id}` paths were replaced by [ADR 0033](0033-project-is-the-it-service.md): a project is the IT service and the API is `/projects/{id}/dr/…`. The rest of this decision stands.

## Context
dra-plan is a separate product (Rust + Angular Material, own Postgres, Keycloak tenants)
for IT service disaster recovery. It shares TestModeller's stack, tenancy model and
gateway, so its functions can live here as one more menu area instead of a second
deployment. dra-plan is large (about 25k lines of Rust, 22 feature slices); this change
merges the core of planning and recovery and lists the rest as follow-ups.

## Decision
- **Own subtree, own words.** `/api/v1/dr/…`, tables `dr_*`, module `dr` in the domain,
  storage and API crates. The test hierarchy is not touched. dra-plan's "scenario" and
  "component" become *disruption* and *element* because AGENTS.md reserves those words.
- **Tenant on the IT service row**, the same idea as ADR 0005 (one column, enforced in
  the guard, not in every query). A new `TenantScope::DrService` resolves
  `/dr/services/{id}`; ids after it are items of the service and every item query in
  storage carries `service_id`, so an item of another service is "not found". Ids in a
  body (`disruptionId`, `elementId`, `runbookId`) go through `require_tenant` with the new
  `TenantScope::DrItem`, and storage checks them against the same service.
- **Items are typed documents in one table** (`dr_items`: id, service id, kind, `data`
  jsonb, version). The domain layer owns the shape: every kind is a serde struct with
  `deny_unknown_fields`, validated with length, range and integrity rules before it is
  stored, and the stored value is the normalised struct, never the raw request body. This
  trades database-level column checks for far less code; foreign references are checked in
  the handler. The service carries the objectives as columns because they are queried.
- **Run state machine in the domain**, runbook snapshot at declare time, optimistic
  version on every run write so two responders cannot overwrite each other.
- **Audit trail without content** (who, what kind, which id, when). Deleting a service
  keeps its audit rows (no foreign key).
- **Contract in its own file**, `docs/specification/openapi-dr.yaml`, because
  `openapi.yaml` and `05-api.md` may only change with explicit approval (AGENTS.md rule 6).
  Folding it into `openapi.yaml` is a follow-up that needs that approval.
- **Security:** `deny_unknown_fields`, length and count limits, parameterised queries only,
  404 across tenants, Editor role for every mutation, no plan content in logs.

## Consequences
- Adding DR kinds is a domain struct plus one match arm.
- No jsonb queries across items; the cockpit loads at most 500 items per kind per service.
- dra-plan's database and Keycloak setup are not carried over; export/import of existing
  dra-plan data is a follow-up.
