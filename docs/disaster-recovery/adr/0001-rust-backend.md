---
title: "ADR-0001: Rust for the backend"
type: adr
status: accepted
tags: [adr, backend, rust]
created: 2026-09-27
updated: 2026-09-27
related: [architecture-overview]
---

> **Imported from the dra-plan project** (now merged into TestModeller, see ADR 0032). Kept as background and requirements. Where this text says *scenario* or *component/microservice*, TestModeller says *disruption* and *element*; where it names dra-plan's own stack (Angular Material, Keycloak organizations, `/api/v1/services/…`), the TestModeller design in 10-disaster-recovery.md applies.


# ADR-0001: Rust for the backend

## Context
The backend hosts the DR plan domain model, the workflow engine and the AI integration. It has to be reliable and easy to deploy in a failure domain separate from the protected services.

## Decision
Implement the backend in Rust as a Cargo workspace.

## Consequences
- Strong typing for the domain model and the workflow states. Compile-time guarantees reduce runtime failures.
- A single static binary makes independent or standby deployment easy.
- The web framework and database crates are still open (open questions).
