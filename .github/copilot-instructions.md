# Copilot Instructions

Read [AGENTS.md](../AGENTS.md) first. It is the source of truth for repository rules.

- Stack: Rust (axum, tokio, serde) backend; Angular (standalone components, signals) frontend.
- UI: Material Design (Angular Material), see [DESIGN.md](../DESIGN.md).
- Spec lives in `docs/specification/`; update it with behavior changes.
- Prefer small, tested changes. No speculative abstractions.
- Disaster recovery: a project is an IT service (ADR 0033); read `docs/disaster-recovery/` (OKF bundle with NIST SP 800-34 and BSI 200-4 guidance) and the `disaster-recovery` skill first.
- UX: for any UI, copy or interaction change follow [UX_AGENT.md](../UX_AGENT.md) and use the `ux` agent (`.github/agents/ux.agent.md`).
- Disaster recovery docs: user guide `docs/guides/disaster-recovery-guide.md`, requirements FR-100 to FR-116, spec `docs/specification/10-disaster-recovery.md`.
