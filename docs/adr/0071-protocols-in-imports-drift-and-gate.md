---
title: Protocols in imports, drift and the gate
type: adr
status: accepted
date: 2026-12-07
tags: [threat-model, import, drift, ci, protocols]
related: [0056-architecture-import.md, 0057-drift-detection.md, 0059-iac-architecture-import.md, 0060-management-view-gate-and-security-debt.md, 0065-protocol-catalogue.md, 0066-services-and-attack-surface.md]
---

# ADR 0071: Protocols in imports, drift and the gate

## Context

Issues #118 and #119. The protocol catalogue (ADR 0065) and services (ADR 0066) are only as good as the data in them, and most of that data already exists in
files: `.tm7` data-flow properties, security group rules, load balancer listeners. Imports created flows without protocol, port or encryption, drift ignored
them, and the pipeline gate could not fail on traffic that crosses a trust boundary in cleartext.

## Decision

- **Import contract** (approved with this change): `ImportFlow` gains `port`, `protocolVersion`, `encrypted` and `authentication`; `ImportComponent` gains
  `services[]` (name, protocol, port, exposure, authentication; at most 20). CSV gets the columns `port`, `protocolVersion`, `encrypted`, `authentication`.
  A bad `port` or `encrypted` value in CSV is `422`. Accepting creates a component's services in the same transaction; the protocol is matched to the
  catalogue and an administrative protocol marks the service `admin`.
- **`.tm7`**: the properties of a data flow are read by display name (protocol, destination port, authentication, encryption). A value the file does not
  carry stays unset; nothing is invented.
- **Infrastructure code** stays a text scanner that evaluates nothing. Inbound rules of security groups, network security groups and firewalls, and load
  balancer listeners, become services on the components that use the group (open to `0.0.0.0/0`, `::/0` or `*` is `internet`, else `internal`); a rule that
  names another group gives a flow from that group's components with the port. A rule opens a port, not a protocol, so the protocol is a **guess** from the
  catalogue's first entry for the default port, and the preview warns. Outbound and deny rules are ignored. Everything is a proposal (rule 8).
- **Drift**: a matched flow whose protocol, port, version, encryption or authentication differs from what the source *states* is `changed` with the
  difference in `detail`; a service is matched by port and compared by protocol and exposure. What the source does not state is not compared. Drift never
  edits the model.
- **Gate**: `GET …/gate` takes `blockCleartextCrossings` (default `false`, so existing pipelines are unchanged). With it, a flow that crosses a trust boundary
  and is in cleartext fails the gate and is listed in `cleartextCrossings`. Cleartext means the answer `no`, or a catalogue protocol that does not encrypt
  itself without the answer `yes`; unknown and custom protocols are not judged.
- **Report**: the *Protocols in use* table gains the count of admin or debug services that partners or the internet can reach; a baseline report has no
  services and shows a dash.

## Consequences

Guessed protocols can be wrong; the warning and the preview are the control. Services cannot be matched by name across sources, so port is the key; a
service without a port is matched by name.
