---
title: AI integration
type: specification
status: draft
tags: [ai, proposals, llm]
related: [02-domain-model.md, 05-api.md, 06-ui.md]
---

# AI integration

## Flow
```mermaid
sequenceDiagram
  UI->>API: POST /ai/proposals {kind, context}
  API->>AI crate: build prompt from template + model context
  AI crate->>LLM: request (structured output)
  LLM-->>AI crate: JSON
  AI crate->>AI crate: validate against domain schema
  AI crate-->>API: Proposals (pending)
  API-->>UI: proposals
  UI->>API: accept / reject
```

## Configuring the provider

The provider is configured in the environment — `.env`, passed to the backend
by `compose.yaml` — not in the UI (ADR 0007). Settings shows what is in effect
and how to change it.

| Variable | Meaning |
| --- | --- |
| `TM_AI_PROVIDER` | `claude`, `ollama`, `openai-compatible` or `none`. The contract's own names `anthropic` and `local` are accepted too. When unset, the stored settings apply. |
| `TM_AI_MODEL` | Model id. Required for Ollama and OpenAI-compatible. |
| `TM_AI_BASE_URL` | The provider's API. Optional for Claude; defaults to `http://localhost:11434/v1` for Ollama; required for OpenAI-compatible. |
| `TM_AI_API_KEY` | Required for Claude; not needed for a local Ollama. Never logged. |
| `TM_AI_MAX_TOKENS` | Optional output budget per request. |

| Setting | `provider` | Endpoint | Key | Model |
| --- | --- | --- | --- | --- |
| `claude` | `anthropic` | optional, defaults to `https://api.anthropic.com` | required | e.g. `claude-opus-5-5` |
| `ollama` | `local` | defaults to `http://localhost:11434/v1` | not needed | e.g. `llama3.1` |
| `openai-compatible` | `openai-compatible` | required | required | required |
| `none` | `none` | — | — | — |

Ollama speaks the OpenAI-compatible protocol under `/v1`, so it needs no
adapter of its own — only its own endpoint.

- Values are validated at startup. An unknown provider, a missing model or a
  non-http endpoint stops the server with a message naming the variable, rather
  than surfacing later as a failed proposal.
- An empty variable means unset. Compose passes an unset `${VAR:-}` through as
  an empty string, and that must not fail parsing or, for the JWT issuer, be
  enforced as a value.
- Inside Docker, `localhost` is the backend container itself. An Ollama on the
  host is `http://host.docker.internal:11434/v1`; compose maps that name on
  Linux.
- When `TM_AI_PROVIDER` is set it is written over the stored settings at
  startup, so `GET /settings/ai` reports what is actually in use.
  `PUT /settings/ai` remains available as the contract defines it, but a change
  made through it lasts only until the next restart.
- A provider key belongs to the endpoint it was entered for. A
  `PUT /settings/ai` that changes `provider` or `baseUrl` without sending
  `apiKey` drops the stored key, so a new URL never receives it. A key from
  `TM_AI_API_KEY` cannot be dropped, so such a change is refused as a bad
  request; change the endpoint in the environment, or send a key with it.

### A misconfigured endpoint

The commonest mistake is pointing the base URL at a website — `ollama.com`, say
— instead of at an API. The answer is an HTML page, and it is reported as such:
"the endpoint returned a web page instead of JSON", with what to check, rather
than as a parse error with the markup quoted back.

## Storing the provider key

The key normally comes from `TM_AI_API_KEY`. A key saved through
`PUT /settings/ai` is stored in `ai_settings`, encrypted, so it survives a
restart:

- Sealed with ChaCha20-Poly1305, with a fresh nonce per write.
- With `TM_SECRET_KEY` (32 bytes, base64 or hex) the sealing key lives outside
  the database, so a dump of the database does not reveal the provider key.
- Without it the server generates a sealing key and stores it in the database.
  The provider key then never appears in plain text in a row, a log or an API
  response — but anyone holding the whole database holds both. The server says
  which mode it is in at startup.
- `TM_AI_API_KEY` wins over a stored key, which is also how an operator
  recovers from a rotated `TM_SECRET_KEY`.
- A key that cannot be decrypted is reported and ignored; it is never fatal.

## Context for a request

The AI endpoints are scoped to a feature, and the editor's ids are its own, so
the UI materialises the project, component, feature and model behind the open
editor through the API before asking (ADR 0006). The model's graph is pushed on
every request, so the assistant reasons about what is on the canvas now.

## Requirements
- Provider trait with adapters (e.g. OpenAI-compatible, Anthropic, local); selected via config.
- Refusals: a declined request (`stop_reason: "refusal"`) fails the job as refused. For models that support it (Claude Opus 5 and 5.5, Claude Sonnet 5.5, the Fable and Mythos 5 families) the Anthropic adapter asks for server-side fallbacks (`fallbacks: "default"`, beta `server-side-fallback-2026-07-01`), so the API retries a refusal on a fallback model first; other models are sent neither.
- Prompt templates versioned in `backend/crates/ai/prompts/`.
- Output must be valid JSON conforming to schema; invalid -> rejected with error, one bounded retry.
- Context sent is limited to the selected model/feature; user can preview it. It includes the names of the feature's
  existing test cases and, as `existingTags`, the tags the feature and those test cases use (at most 50), so proposed
  test cases reuse the team's labels (ADR 0046). A proposed test case may carry up to three `tags`; tags that are too
  long are dropped rather than failing the proposal, and they are saved only when the proposal is accepted.
- `test-data` proposals (ADR 0031) suggest equivalence partitions for existing variables of the
  request's model (`modelId` required). The answer is checked like a partition edit: unknown
  variables, bad ranges and overlaps reject the whole answer. Accepting replaces the partitions
  of the named variables and records a new model version; pending proposals change nothing.
- No auto-accept. Accepted proposals carry `origin = ai` and the model id.
- Untrusted content: ignore instructions inside model data; no tool calls; rate limits and token budgets per project.
- Limits: a project may start 10 AI requests a minute (the threat model assistant counts per threat model, which is one per project), and a tenant may have 4 AI jobs running at once. Over either limit the request is refused with `429` before a job is created. Per-project token budgets are not implemented yet.
- Secrets come from the environment or the encrypted column above; they are
  never logged and never returned by the API.

## Threat model assistant

The threat modeling workspace uses the same provider, retry and prompt
versioning as the model editor (ADR 0013). A request names a kind, an optional
free-text instruction and optional target ids; it runs as a job and creates
pending proposals in `tm_proposals`.

| Kind | Proposes | Accept creates |
| --- | --- | --- |
| `tm-architecture` | zones, assets, components, flows (refer to each other and to existing entities by name) | the entities, in dependency order, in one transaction |
| `tm-threats` (STRIDE variant when the method is `stride`: proposes threats for uncovered cells of the matrix, no ratings) | threats with at least one existing target | open threats, origin `ai` |
| `tm-ratings` | likelihood and impact of one rating of one threat | that rating only |
| `tm-controls` | controls for threats, or a link to an existing control | a planned control, or a link |
| `tm-security-tests` | tailored tests for threats and controls | draft tests, origin `ai` |
| `tm-review` | advisory findings in text | nothing |

- **Context:** one threat model only, rendered as JSON, descriptions cut to 400 characters and the whole capped (about 24k tokens). Over the cap the context is reduced to the targets and their neighbours and flagged `truncated`. Provider keys, tenant ids and user data are never included. `previewContext` returns exactly what would be sent.
- **Opt-in:** `aiEnabled` is false for every new threat model; enabling shows the provider and the endpoint host.
- **Untrusted content:** user-entered text is passed as delimited data; there are no tool calls. Output must parse into typed payloads that reject unknown fields, so `status`, `treatment`, `acceptance`, `evidence`, `thresholds` and anything that deletes cannot be set by AI.
- **Validation:** taxonomy values, ranges, unique names, at least one existing target, every id in this threat model. One retry with the validation error, then the job fails. Accept validates again against the current state.
- **Budgets:** the token budget of the provider settings and the per-project rate limit of the editor assistant apply. Logs carry kind, prompt version, model id, sizes and outcome, never content.
- **Provenance:** `origin = ai` and `source` = model id on created entities; pending proposals are not counted anywhere.

## Disaster recovery assistant

Each stage of the disaster recovery guide ([10-disaster-recovery.md](10-disaster-recovery.md)) can ask the
provider for drafts: `POST /projects/{id}/dr/assistant` with the stage, optionally a kind and an instruction
([openapi-dr.yaml](openapi-dr.yaml), [ADR 0034](../adr/0034-dr-assistant.md)). It knows the standards: the
system prompt (`dr-system.v1.md`) summarises NIST SP 800-34 Rev. 1 and BSI-Standard 200-4 (DER.4, CON.3) by
guide stage; the same knowledge is in the OKF bundle [docs/disaster-recovery](../disaster-recovery/README.md).

| Stage | Can propose |
| --- | --- |
| Business impact | business impacts |
| Elements and dependencies | elements |
| Disruptions | disruptions |
| Strategies | strategies |
| Runbooks | runbooks with steps |
| People and communication | roles, communication rules |
| Test and plan | action items |
| IT service | the objectives (`profile`: criticality, MTPD, RTO, RPO), derived from the business impacts; accepting applies them with the profile `PATCH`, keeping the owner, which is never proposed |

- **Nothing is stored by the request.** The answer is a list of drafts; the UI shows them as proposal cards.
  *Accept* creates the item through the normal item route (same validation, tenant checks, audit), *Reject*
  drops it. There is no proposal table and no job (AGENTS.md rule 8).
- **It decides nothing.** A draft that sets a disruption's `decision`, a runbook's `status` to approved, a
  strategy's `implementation`, a role's person, deputy or contact, an action item's owner, due date or status, or the owner of the IT service
  is rejected (one retry with the reason, then 502). Drafts never refer to ids.
- **Validated as the item it would become:** `tm_domain::dr::normalize`, so unknown fields, lengths, ranges and
  the RTO ≤ MTPD rules apply.
- **Context:** the service (name, owner, criticality, objectives) and short lines of what it holds, each entry cut to
  160 characters, 60 per list, 24k characters in all. No ids, tenant or user data; the delimiters cannot be closed
  by the plan text. Prompts forbid secrets in any field.
- **Limits:** the per-project rate limit and the per-tenant concurrency cap of the other assistants; Editor role
  (it is a `POST`); 503 when no provider is configured. Logs carry kind, stage, prompt version and outcome, never
  content. The audit trail records that the assistant was used, not what it said.

## Jobs and retention

Both kinds of job (feature proposals and threat model proposals) run through
the same code path: rate limit and per-tenant slot first, then the job record,
then the provider call, then the stored result. Logs carry kind, model id,
sizes and outcome, never the failure text (it can quote user content); the
text is returned to the user through the job.

Finished jobs (`succeeded`, `failed`) are deleted `TM_AI_JOB_RETENTION_DAYS`
(default 7) after their last update, and accepted or rejected proposals
`TM_AI_PROPOSAL_RETENTION_DAYS` (default 90) after the decision; `0` keeps
them. Pending proposals and queued or running jobs are never deleted (AGENTS.md
rule 8). Accepted entities are unaffected: only the proposal record goes.
A deleted job reads as `404` on `GET /jobs/{id}`. See
[ADR 0019](../adr/0019-ai-history-retention.md).

