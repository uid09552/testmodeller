# AGENTS.md

Guidance for AI agents working in this repository.

## Project

TestModeller: model-based testing tool. See [docs/specification/00-overview.md](docs/specification/00-overview.md).

## Rules

1. Spec first: read the relevant file in `docs/specification/` before changing code. If the spec is wrong or missing, update it in the same change.
2. Record significant technical decisions as an ADR in `docs/adr/`.
3. Follow the guides: [Rust](docs/guides/rust-coding-guide.md), [Angular](docs/guides/angular-coding-guide.md), [Testing](docs/guides/testing-guide.md), [Workflow](docs/guides/workflow.md).
4. Keep changes small and scoped; do not refactor unrelated code.
5. Backend and frontend communicate only through the HTTP API defined in `docs/specification/openapi.yaml` (summary in `05-api.md`). Change the contract first, then both sides.
6. NEVER change the API spec (`openapi.yaml`, `05-api.md`) without explicit user approval. Propose the change, wait for approval, then apply it. Implementation must conform to the spec as written.
7. Terminology: Project > Component > Feature > Model. "Scenario" refers only to a feature's `scenarioDescription`.
8. AI-generated output (proposals) is never persisted as accepted data without explicit user approval.
9. UI uses Material Design through Angular Material (https://material.angular.dev/, [ADR 0036](docs/adr/0036-material-design-system.md)). Read [DESIGN.md](DESIGN.md) before any change in `frontend/` and follow it: Angular Material components where one exists, `--mat-sys-*` / `--tm-*` tokens and `tm-*` type classes only (no hex/px literals, no `::ng-deep`, no new custom tokens), light and dark scheme, Material Symbols icons. Boxes that sit side by side are aligned with Bootstrap's grid only (`row` / `col-*`, [ADR 0037](docs/adr/0037-bootstrap-grid-for-layout.md)), never with Bootstrap components. A frontend change that violates DESIGN.md is not done. UX principles, writing rules and the verification summary are in [UX_AGENT.md](UX_AGENT.md); use the UX agent for UI work and reviews.
10. Tenant checks are always needed. The tenant guard checks ids in the path; every id that arrives any other way (request body, query, MCP tool argument) must be checked with `tenant_guard::require_tenant` in the handler, even when storage also checks it against a parent. Add a cross-tenant test for each new one ([ADR 0005](docs/adr/0005-jwt-auth-and-tenancy.md)).
11. Disaster recovery: a **project is an IT service** ([ADR 0033](docs/adr/0033-project-is-the-it-service.md)). Its plan lives below the project (API `/projects/{id}/dr/…`, contract `docs/specification/openapi-dr.yaml`, pages `/disaster-recovery/:projectId/…`). Read the OKF bundle [docs/disaster-recovery/](docs/disaster-recovery/README.md) (NIST SP 800-34, BSI 200-4, guide implementation) and use the `disaster-recovery` skill before changing it. Say *disruption* and *element*, not scenario and component.

## Where things live

| Area | Path |
| --- | --- |
| Domain model, pure logic | `backend/crates/domain` |
| Test generation algorithms | `backend/crates/generation` |
| LLM integration | `backend/crates/ai` |
| MCP protocol and tools | `backend/crates/mcp` (transport and API keys in `backend/crates/api`) |
| Persistence | `backend/crates/storage` |
| HTTP API (binary) | `backend/crates/api` |
| Angular app | `frontend/` |
| Design system (Material Design, Angular Material) | `DESIGN.md` |
| Disaster recovery (domain, analyses) | `backend/crates/domain/src/dr.rs`, `dr_plan.rs` |
| Disaster recovery (UI, guide) | `frontend/src/features/disaster-recovery/` |
| Disaster recovery knowledge (OKF bundle, NIST, BSI) | `docs/disaster-recovery/` |
| Disaster recovery user guide, requirements | `docs/guides/disaster-recovery-guide.md`, FR-100 to FR-116 in `docs/specification/03-requirements.md` |
| UX agent contract | `UX_AGENT.md` |

## Custom agents and skills

- Agents: `.github/agents/` (Copilot) and `.claude/agents/` (Claude Code); the UX agent (`ux`) follows [UX_AGENT.md](UX_AGENT.md)
- Skills: `.github/skills/` (rust-development, angular-development, mbt-domain, ai-proposals, spec-writing, disaster-recovery, ux)
- Prompts: `.github/prompts/`

## Definition of done

- Spec and docs updated
- Tests added/updated and passing
- `cargo fmt`, `cargo clippy -D warnings`, `ng lint` clean
- Frontend changes pass the review checklist in `DESIGN.md`
