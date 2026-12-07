---
title: Services on components and the attack surface
type: adr
status: accepted
date: 2026-12-07
tags: [threat-model, services, attack-surface]
related: [0065-protocol-catalogue.md, ../specification/09-threat-modeling.md]
---

# ADR 0066: Services on components and the attack surface

## Context

Issue #114. A component had `technology` and `internetFacing` only, so "HTTPS on 443 to the internet and SSH on 22 to management" was one box.

## Decision

- **Services** (`tm_services`, one table, `ON DELETE CASCADE` with the component): component, name (unique per component), protocol (ADR 0065),
  port, exposure (`internal`, `partner`, `internet`, `management`), authentication, purpose (`business`, `admin`, `health`, `debug`).
  Under `/threat-models/{id}/services`; `componentId` in the body is checked by storage against the same threat model, and a flow's
  `targetServiceId` must belong to the flow's target component (`422` otherwise). Cross-tenant tests cover both.
- **Derived `internetFacing`:** applied when the model is loaded, for components that have services, so rules, tasks and views all see it. The
  stored flag is untouched and still used for components without services.
- **Threat targets stay components.** The service is shown on the flow (`targetServiceId`, which defaults the flow's protocol and port); no new
  target kind, so threats, controls and the STRIDE matrix are unchanged.
- **Attack surface** (`GET …/attack-surface`): read-only, most exposed first; an admin or debug service (by purpose, or an administrative
  protocol) exposed to the internet or a partner is flagged `admin-or-debug-service-exposed`. It never changes a rating.
- A deleted service leaves its flows (`ON DELETE SET NULL`).

## Consequences

Later work (protocol-aware rules #115, AI proposals #116) can read services. A service does not yet appear in imports or drift (#118).
