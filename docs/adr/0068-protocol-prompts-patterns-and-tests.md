---
title: Protocol facts in AI prompts, control patterns and test templates
type: adr
status: accepted
date: 2026-12-07
tags: [threat-model, ai, patterns, security-tests, protocols]
related: [0067-protocol-aware-stride-rules.md, 0054-control-patterns.md]
---

# ADR 0068: Protocol facts in AI prompts, control patterns and test templates

## Decision
- **AI.** The context JSON gives each flow `protocolText`, `port`, `protocolVersion` and catalogue `protocolFacts`, plus a `services` array. The threat, STRIDE and review prompts become version 2 (`TM_PROMPT_VERSION = "v2"`) and ask for protocol weaknesses and contradictions. The UI offers *Propose threats for this protocol* on a flow and a service; it sends the existing proposals request with the flow or service as target. Proposals are saved only on acceptance.
- **Patterns.** A pattern may list protocols instead of component types. A protocol pattern suits a component with a flow into or out of it that uses one of the protocols and covers open threats on the component and on those flows. Accepting links a threat on such a flow to the pattern's control. The pattern DTO is unchanged.
- **Test templates.** `TEMPLATE_VERSION` becomes 2; `TRANSPORT-FLOW` and `AUTH-FLOW` use protocol-specific steps for flows with a catalogue protocol. Existing tests keep their template key and version.

## Consequences
No API contract change. Tests generated earlier are not rewritten.
