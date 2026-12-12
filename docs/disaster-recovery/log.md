---
title: Disaster recovery knowledge base log
type: index
status: active
tags: [index, log, okf]
related: [README.md]
---

# Log

Notable changes to this knowledge base, newest first.

## 2026-12-12

- **Revision**: [standards-reference.md](standards-reference.md) maps seven ISO 22301 clauses (8.2.2 to 10.2); the compliance check has 21 requirements (issue #158).

## 2026-11-29

- **New**: [../guides/disaster-recovery-guide.md](../guides/disaster-recovery-guide.md), the user guide; README, documentation home, overview, domain model, requirements FR-100 to FR-116, architecture overview and user management updated with disaster recovery.
- **Revision**: [guide-implementation.md](guide-implementation.md) names the `ux` agent for UI work; the guide page was reviewed against [UX_AGENT.md](../../UX_AGENT.md) (issue 60) and its findings fixed.

- **Revision**: [standards-reference.md](standards-reference.md) says how MTPD, RTO and criticality follow from the BIA; the assistant's IT service stage proposes them (`dr-v2` prompt).

- **Revision**: [guide-implementation.md](guide-implementation.md) documents the in-app AI assistant and that its prompt knowledge (`dr-system.v1.md`) is a condensed copy of [standards-reference.md](standards-reference.md).

- **Revision**: MCP tools `tm_dr_*` read, create and change the plan; approvals and recovery runs stay with people (ADR 0045).
- **Revision**: a project has a disaster recovery plan only when it is created, and the plan can be deleted (ADR 0044).
- **New**: [standards-reference.md](standards-reference.md) maps NIST SP 800-34 Rev. 1 and BSI 200-4 to the guide stages, data and checks.
- **New**: [guide-implementation.md](guide-implementation.md) for implementers: stages, routes, kinds, API, rules, tests.
- **Revision**: [README.md](README.md) is now the OKF bundle root; the project is the IT service (ADR 0033).
- **Import**: dra-plan's knowledge base (domain, workflows, requirements, ADRs, architecture, notes), see the README.
- **Revision**: evidence files for runs, tests and action items with a package export (FR-159, ADR 0080).
