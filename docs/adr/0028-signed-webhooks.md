---
title: 0028. Signed outbound webhooks with an SSRF guard
type: adr
status: accepted
date: 2026-11-28
tags: [integration, security, webhooks]
related: [0015-api-keys-and-mcp.md, ../specification/05-api.md]
---

# 0028. Signed outbound webhooks with an SSRF guard

## Context
CI and chat tools want to know when test cases were generated, results imported
or a proposal decided, without polling. A webhook is a URL a user types that the
server then calls: the classic server-side request forgery risk (cloud metadata
at 169.254.169.254, services on the server's own network).

## Decision
- **Per project.** A webhook belongs to one project (tenant through its parent;
  the id in the path, so the tenant guard covers it, with a rule that a webhook id
  after a project id is an item of that project). Editor role to change; at most 10.
- **Egress guard** (`egress.rs`), applied when a URL is saved and again for every
  delivery: `https` only, no credentials, no `localhost`; the host is resolved by
  the server and every address must be public (loopback, private, link-local,
  carrier-grade NAT, multicast, unspecified, documentation, reserved, and
  IPv4-mapped or NAT64 forms of them are refused); the request connects to the
  address that was checked (the client is pinned to it, so a second DNS answer
  cannot swap the target); no redirects, no proxy, 5 s timeout, no response body
  read. `TM_WEBHOOK_ALLOW_PRIVATE` (off) lifts this for development and tests.
- **Signing.** A secret (256 random bits, `whsec_`) is created on the server,
  sealed with the existing `SecretStore`, shown once on create and rotate. Each
  request carries `X-TM-Signature: t=<unix>,v1=HMAC-SHA256(secret, "<t>.<body>")`.
- **Events and payloads.** `testCases.generated`, `results.imported`,
  `proposal.decided`; ids and counts only, so a leaked URL or log shows no model
  content.
- **Delivery** is a queue in the database, sent by an in-process worker: queued in
  the causing request, never blocking it; retried after 1 min, 5 min, 30 min and
  2 h, then `failed`; finished rows kept 30 days. A `sending` row left by a crash
  is requeued at start. Delivery is at least once.

## Consequences
- A receiver must tolerate duplicates (the delivery id is stable) and verify
  the signature and timestamp.
- Not covered: a read-only Jira or Azure DevOps lookup (it would reuse the
  guard and secret storage but needs its own contract), webhook management in the
  UI, and a delivery limit per webhook. Changing `TM_SECRET_KEY` makes stored
  secrets unreadable; rotate them.
- A receiver behind a name that resolves to a public address at check time and to
  a private one later is still refused at delivery, because the check repeats.
