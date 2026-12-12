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
- Reading needs the new **`Admin` role** (claim value `admin`, matched case-insensitively like the others). It does
  what an `Editor` does and also reads the audit log; the highest role in the claim wins and `--dev-mode` runs as
  `Admin`. API keys never carry it: a key of an admin is an `Editor` key. Wider role management (invitations, SSO,
  more roles) stays with #164.

## Consequences

- Changes made through the MCP endpoint are recorded like any other: its tool calls run through the same router
  under the key owner's `sub`. The tracker's webhook and background sync, which set a control to *implemented* with no
  user, record the actor `tracker`.
- The DR audit trail stays as it is; its entries are not copied.
- There is no retention job; rows are small and a purge by age is a follow-up.
