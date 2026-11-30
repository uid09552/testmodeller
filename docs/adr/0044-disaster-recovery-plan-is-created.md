# 44. A disaster recovery plan is created, not implied

Date: 2026-11-30

## Status

Accepted. Changes how [ADR 0033](0033-project-is-the-it-service.md) treats a project without a profile.

## Context

Every project read as an IT service with default disaster recovery data, so every project showed a *Disaster
recovery* row in the tree and a readiness on the Explorer page, even if nobody wanted a plan. The threat model
(TRA) works the other way: it exists only when it is created.

## Decision

- A plan is the `dr_services` row of the project. It is made by `POST /projects/{id}/dr` (defaults, version 1, 409 if it
  exists) and removed by `DELETE /projects/{id}/dr` (with elements, dependencies, runbooks, runs, tests and
  plan versions; the project and the audit trail stay). Both are Editor actions.
- Without a plan the project has no disaster recovery: `GET` and `PATCH` of `/projects/{id}/dr`, the item routes and the
  analyses are 404, and writing never creates the plan (the lazy creation in `PATCH` and in the item routes is gone).
- `GET /dr/cockpit` lists only projects with a plan.
- In the UI the tree shows the DR row only for projects with a plan; the project's menu has *New disaster recovery plan*, the
  DR row's menu has *Open* and *Delete*, like the threat model.

## Consequences

- No data migration: a row already exists for every project that has any disaster recovery data, because items
  reference it; a project that only ever showed the defaults loses its DR row until someone creates a plan.
- Deleting a plan cannot be undone; the UI asks first.
