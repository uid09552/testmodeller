---
title: Vision and Scope
type: overview
status: draft
tags: [vision, scope]
created: 2026-09-27
updated: 2026-09-27
related: [open-questions, plan-authoring, recovery-execution]
---

> **Imported from the dra-plan project** (now merged into TestModeller, see ADR 0032). Kept as background and requirements. Where this text says *scenario* or *component/microservice*, TestModeller says *disruption* and *element*; where it names dra-plan's own stack (Angular Material, Keycloak organizations, `/api/v1/services/…`), the TestModeller design in 10-disaster-recovery.md applies.


# Vision and Scope

## Problem
DR plans for IT services are often incomplete, outdated, or stored in formats that are hard to use under pressure. When a disaster happens, responders need a clear, current, step-by-step guide, not a 60-page document.

## Vision
A workflow-driven tool that:
1. **Guides plan creation** through a structured, step-by-step workflow (plan authoring), with AI assistance that suggests content, detects gaps and inconsistencies, and asks the right questions.
2. **Supports recovery** during an incident (recovery execution) by turning the plan into an interactive, trackable runbook with AI-assisted troubleshooting.

## Target users
- **Service owners / IT architects:** author and maintain DR plans.
- **Operations / on-call engineers:** run recoveries.
- **DR / BCM coordinators:** oversee coverage, reviews and tests.
- **Auditors:** check plan completeness and test evidence.

## In scope (initial)
- Multi-tenant: tenant → IT service → microservice → DR items (dr plan model)
- A guided 15-step authoring workflow based on NIST SP 800-34 and BSI 200-4 (plan authoring, standards mapping)
- Business impact analysis, and scenario brainstorming, consolidation and selection
- Service dependency capture
- RTO/RPO definition, consistency checks and gap checks (Soll-Ist)
- DR test planning and result measurement (target vs. achieved RTO/RPO)
- Guided recovery runbook execution with progress tracking and a timeline
- Plan export (for example Markdown/PDF) for offline availability

## Out of scope (initial)
- Automated execution of recovery actions against infrastructure
- Full Business Continuity Management (BCM) beyond IT services
- Monitoring and alerting (integrations may come later)

## Guiding principles
- **Usable in a crisis:** works under stress and degraded conditions.
- **Human in control:** AI advises, humans decide.
- **Plans stay portable:** export always works, and there is no lock-in.
