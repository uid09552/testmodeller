---
title: Audit log of all areas
type: adr
status: accepted
date: 2026-12-11
tags: [audit, security, api]
related: [0005-jwt-auth-and-tenancy.md, 0032-disaster-recovery-module.md]
---

# ADR 0077: Audit log of all areas

## Context

Only disaster recovery had an audit trail, and nothing read it for the other areas (#163).

## Decision

- A middleware inside authentication and the tenant guard records every **successful** `POST`, `PUT`, `PATCH` and
  `DELETE` of the protected API: actor (`sub`), area, action, entity kind, entity id and time, in `audit_log`
  (migration 0042). It derives them from the method and the path only and never reads a body, so no plan, model or
  secret can get in. The id of a created thing is not in the path and stays empty. A failure to write is logged and
  does not fail the request.
- The area comes from the first path segment (`projects`, `models`, `test-cases`, `threat-model`, `disaster-recovery`,
  `settings`, `ai`, `other`).
- `GET /audit` and `GET /audit/export` (CSV, formula-safe cells) read it for the caller's tenant only, filtered by actor,
  area and time, at most 5,000 rows.
- There is **no admin role** (only `User` and `Editor`), so reading needs `Editor` for now; the role model is a
  separate issue (#164). Switching to an admin role is a check in one place.

## Consequences

- Changes made by the MCP endpoint and the tracker webhooks are not recorded yet (they do not pass this layer).
- The DR audit trail stays as it is; its entries are not copied.
- There is no retention job; rows are small and a purge by age is a follow-up.
