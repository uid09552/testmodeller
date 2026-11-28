---
title: Testing guide
type: guide
status: active
tags: [testing, quality]
related: [rust-coding-guide.md, angular-coding-guide.md]
---

# Testing guide

| Level | Backend | Frontend |
| --- | --- | --- |
| Unit | `cargo test` in-module | component/service tests |
| Property | `proptest` for generation (coverage achieved, determinism) | n/a |
| Integration | `backend/crates/api/tests` and `backend/crates/storage/tests` against PostgreSQL in Docker (testcontainers) | HTTP mocked |

In `api/tests`, `common::app()` gives each test a fresh database on one PostgreSQL container shared by the test binary, so a test costs a database, not a container. Tests run in dev auth mode unless they need the real JWT path: `tests/jwt.rs` shows how to serve a local JWKS, sign ES256 tokens with a throwaway key and test signature, expiry, tenant claim, role rule and tenant isolation. `common::Stub` is an OpenAI-compatible endpoint that answers from a queue, for AI flows.
| E2E | Playwright against running stack | `frontend/e2e` |

- Every requirement (`FR-*`) maps to at least one test; reference the ID in the test name or comment.
- AI tests use a fake `LlmProvider`; never call real providers in CI.
- Bug fixes start with a failing test.
