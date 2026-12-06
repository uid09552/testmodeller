---
title: Protocols shown in the diagram, flows table, report and management view
type: adr
status: accepted
date: 2026-12-06
tags: [threat-model, protocols, ui]
related: [0060-management-view-gate-and-security-debt.md, ../specification/09-threat-modeling.md]
---

# ADR 0064: Protocols shown in the diagram, flows table, report and management view

## Context

Issue #119. A reviewer cannot see where cleartext or administrative protocols cross a trust boundary. The structured protocol and
service model (#113, #114) does not exist yet, and the API contract is unchanged without approval (AGENTS.md rule 6).

## Decision

- A **read-only projection in the frontend** (`state/protocols.ts`) reads the free-text `protocol` of a flow (name, optional port) and its
  `encrypted` answer. Transport is *encrypted*, *cleartext* or *not documented*: the answer wins, the protocol name is the fallback.
  Nothing is stored and no rating or status changes.
- **Data flows table:** Port and Transport columns, filters for protocol and "cleartext across a boundary".
- **Diagram:** a *Protocols* toggle labels flows with protocol and draws cleartext crossings dashed with a ⚠ sign and a legend (not colour only).
- **Report:** protocol and transport columns and a "Protocols in use" table, also in the Markdown export.
- **Management view:** KPIs for cleartext and administrative-protocol crossings.
- **Not done:** the optional gate check and any service column need an API change (gate query) and #114 (services); they stay open in #119.

## Consequences

Works today with free text; when #113 adds a structured protocol, only `protocols.ts` changes.
