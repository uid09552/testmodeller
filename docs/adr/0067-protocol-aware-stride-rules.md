---
title: Protocol-aware STRIDE rules (ruleset version 3)
type: adr
status: accepted
date: 2026-12-07
tags: [threat-model, stride, protocols]
related: [0051-stride-rules-ai-and-mcp.md, 0065-protocol-catalogue.md, 0066-services-and-attack-surface.md]
---

# ADR 0067: Protocol-aware STRIDE rules (ruleset version 3)

## Context
Flows now name a protocol from the catalogue (ADR 0065) and components expose services (ADR 0066). The rules of version 2 ignore both.

## Decision
- Add twelve rules (see spec 09): cleartext across a boundary (information disclosure, tampering), administrative protocols (elevation of privilege, spoofing), exposed administrative or debug services, broker, directory, file transfer and stateless protocols. Rules of one STRIDE pair share one match function.
- Rules read catalogue facts only (`encrypts`, `admin`, protocol groups). A custom or empty protocol matches none, so no rule guesses from free text.
- Keys keep the form `<ruleId>:<kind>:<id>`; the keys of versions 1 and 2 are unchanged and dismissed matches stay dismissed. `RULESET_VERSION` becomes 3.
- Matches are candidates with an explanation, never open threats (AGENTS.md rule 8 spirit).

## Consequences
Models with documented protocols get more candidates, each with missing information to confirm or dismiss. No API change.
