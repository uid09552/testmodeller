---
title: 0034. A stateless AI assistant for the disaster recovery guide
type: adr
status: accepted
date: 2026-11-29
tags: [ai, disaster-recovery, security]
related: [0003-ai-chat-on-proposal-endpoints.md, 0013-threat-model-proposals-store.md, 0032-disaster-recovery-module.md, 0033-project-is-the-it-service.md, ../specification/07-ai-integration.md]
---

# 0034. A stateless AI assistant for the disaster recovery guide

## Context
The guide asks an owner to write many items in eight stages. An assistant that knows NIST SP 800-34 and
BSI 200-4 can draft them from what the IT service holds. The test and threat model assistants store proposals
and run as jobs (ADR 0003, 0013). Drafts for the guide are small, quick and each accepted through a form the
owner could have filled in anyway.

## Decision
- **One synchronous endpoint**, `POST /projects/{id}/dr/assistant`, no job and no proposal table. The answer
  is the list of validated drafts. Accepting a draft is the normal `POST` of the item, so validation, tenant
  checks, caps and audit are the ones every item has, and rule 8 holds: nothing is persisted without the owner.
- **Knowledge in the prompt**, not retrieved: `dr-system.v1.md` in the AI crate summarises the standards by
  guide stage and states the rules. The OKF bundle `docs/disaster-recovery/` is the readable source; a prompt
  cannot include files outside the crate (the backend is built alone), so the two are kept in step by hand
  (see the bundle's implementation guide).
- **The assistant decides nothing:** decisions, approvals, results and people are refused by validation, not
  only asked for in the prompt. Drafts cannot refer to ids.
- **Same budgets and limits** as the other assistants: provider settings, per-project rate limit, per-tenant
  concurrency, Editor role.

- **The IT service stage proposes the objectives** (`profile`), derived from the business impacts. The draft is a
  `ProfileInput` without an owner; accepting reads the current profile and sends the whole profile through the
  normal `PATCH` with its version, so a concurrent edit is a 412 and the owner is kept.

## Consequences
- No history of what the assistant proposed; the audit trail only says it was used.
- A timeout of the request (120 s) bounds a slow provider; a long job would need the job mechanism.
- Adding a kind means one entry in `KINDS`, a shape line in the prompt and an entry in the UI's stage map.
