---
title: Protocol catalogue on data flows
type: adr
status: accepted
date: 2026-12-07
tags: [threat-model, protocols]
related: [0064-protocols-in-views.md, 0066-services-and-attack-surface.md, ../specification/09-threat-modeling.md]
---

# ADR 0065: Protocol catalogue on data flows

## Context

Issue #113. `protocol` on a flow was free text (`https`, `HTTPS/443`, `TLS`), so it could not be filtered or reasoned about, and a flow could
say `HTTP` and `encrypted: yes` without a warning.

## Decision

- A **versioned catalogue** in the domain (`threat/protocols.rs`, about 45 entries). Each entry: stable `key`, name, default port, layer
  (transport or application), `encrypts`, `authenticates`, `admin`. A key is never reused; adding or changing an entry bumps the version.
  `GET /protocols` serves it (the same for every tenant, no tenant data).
- A flow stores `protocol` (key or `custom`), `protocolText` (text of a `custom` one), `port` and `protocolVersion`.
- **Migration by normalisation, not SQL:** the catalogue lives in Rust, so values written earlier are matched case-insensitively (name, key,
  aliases, a trailing `:port` ignored) when read, and rewritten on the next save; unmatched text becomes `custom` with its text. Input from the
  API, imports and AI proposals is normalised the same way when written.
- **Contradiction warning** (`PROTOCOL_CLEARTEXT_MARKED_ENCRYPTED`, `PROTOCOL_ENCRYPTED_MARKED_CLEARTEXT`). The encrypted answer is never set
  automatically; the editor offers a suggestion the person confirms (AGENTS.md rule 8 in spirit: no silent changes).

## Consequences

Free text is still accepted, so imports and old clients keep working. The views of ADR 0064 read the catalogue-backed fields.
