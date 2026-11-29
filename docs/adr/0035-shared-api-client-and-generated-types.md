---
title: 0035. A shared API client and types generated from the OpenAPI contract
type: adr
status: accepted
date: 2026-11-29
tags: [frontend, api, codegen]
related: [0005-jwt-auth-and-tenancy.md, 0014-siemens-ix-design-system.md, ../specification/05-api.md, ../guides/angular-coding-guide.md]
---

# 0035. A shared API client and types generated from the OpenAPI contract

## Context
The frontend had seven API services in `core/api` that each repeated the base URL and their own error wrapper,
in two styles (promise thunks and observables), plus cursor-paging loops copied three times. Their wire types were
hand-written and spread over files, so a change in `openapi.yaml` was not caught by the compiler.

## Decision
- **One HTTP helper**, `ApiClient` (`core/api/api-client.ts`): owns `/api/v1`, JSON, query parameters,
  `If-Match` (`version` option), text bodies, cursor paging (`allPages`) and maps every failure to `ApiError`
  (`toApiError`, unchanged). Services keep their typed public methods; callers do not change.
- **Types are generated** from `docs/specification/openapi.yaml` and `openapi-dr.yaml` with `openapi-typescript`
  (devDependency) into `frontend/src/core/api/generated/`. The files are **committed**, so the build needs no
  generator and a spec change shows up as a reviewable diff. Options: defaults optional, empty objects `unknown`.
- **Drift check:** `npm run gen:api:check` (also `make gen-api-check`) regenerates to a temporary directory and
  fails if the committed files differ. Run it in CI next to lint and tests.
- **Hand-written types remain** where the client is deliberately looser or richer than the spec (for example
  `Problem`, nullable fields cleared by `PUT`, the editor's statuses). Matching types are aliases of the generated
  ones; `core/api/contract-guard.ts` makes the compiler check the kept ones against the spec and lists the known drift.
- The spec is read-only for this work (AGENTS.md rule 6). The generator reads a quoted copy of one description
  in `openapi.yaml` that is not valid YAML; the workaround in `scripts/gen-api.mjs` goes away when the spec is fixed.

## Consequences
- A new endpoint is one line in a service; a new schema is `npm run gen:api` and an alias.
- A new dev dependency (`openapi-typescript`, not shipped to the browser).
- Generated code is large (about 8,000 lines) but excluded from lint and type-only, so it adds nothing to the bundle.
