---
name: disaster-recovery
description: Disaster recovery planning and the guide in TestModeller (NIST SP 800-34, BSI 200-4). Use when working on the Disaster recovery area, the guide, BIA, the deployment diagram, runbooks, recovery runs, readiness or compliance.
---

# Disaster recovery

- **A project is an IT service** (ADR 0033). Disaster recovery pages live below a project: `/disaster-recovery/:projectId/<page>`; the guide's stages are routes `…/guide/<stage>`. API: `/projects/{id}/dr/…` (contract `docs/specification/openapi-dr.yaml`).
- Words: *disruption* (not scenario), *element* (not component); both words are reserved elsewhere (AGENTS.md rule 7).
- Load the OKF bundle `docs/disaster-recovery/`: start with `standards-reference.md` (NIST SP 800-34 Rev. 1 and BSI 200-4, DER.4, CON.3 mapped to stages, data and checks) and `guide-implementation.md` (where things live, how to add a stage or a kind, rules).
- Rules to keep: RTO ≤ MTPD; element objectives within the service's; plan approval needs objectives and an approved runbook; a recovery runs on a runbook snapshot; secrets are referenced, never stored in plans; no plan content in logs.
- Every body id is tenant-checked with `require_tenant` (`TenantScope::DrItem`) and cross-tenant tested (AGENTS.md rule 10).
- AI output about a plan is advisory and never approves, declares or runs anything (AGENTS.md rule 8).
- Update the spec (`10-disaster-recovery.md`, `06-ui.md`), the OKF bundle and `docs/disaster-recovery/log.md` with behaviour changes.
- The in-app AI assistant (`ai/src/dr.rs`, prompt `ai/prompts/dr-system.v1.md`, ADR 0034) carries a condensed copy of the NIST/BSI knowledge: change both together and bump `DR_PROMPT_VERSION`. Drafts are never stored by the request, never decide, never refer to ids.
- User-facing behaviour is described in `docs/guides/disaster-recovery-guide.md`; requirements are FR-100 to FR-116 in `docs/specification/03-requirements.md`. Keep both in step with behaviour changes. For UI work hand over to the `ux` agent (`UX_AGENT.md`).
