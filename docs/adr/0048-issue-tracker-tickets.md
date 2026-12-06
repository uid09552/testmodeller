---
title: Issue tracker tickets for threats and controls (Jira, Azure DevOps)
type: adr
status: accepted
date: 2026-12-06
tags: [api, threat-model, integration, security]
related: [0028-signed-webhooks.md, 0011-threat-model-entities-and-security-tests.md, ../specification/05-api.md, ../specification/09-threat-modeling.md]
---

# ADR 0048: Issue tracker tickets for threats and controls

## Context

Mitigations are worked in a ticket system, not in the threat model. Issue #99 (from *Threat Modeling for Dummies*) asks
for a ticket per mitigation, with the status flowing back. Only Jira and Azure DevOps are in scope; Azure DevOps must
work with a personal access token (PAT).

## Decision

- **One connection per project** (`tracker_connections`): `jira-cloud` (e-mail and API token, REST v3, Atlassian
  document format for the description), `jira-server` (Jira Data Center, personal access token as bearer, REST v2) or
  `azure-devops` (PAT as the basic-auth password with an empty user name, work item API 7.1, JSON patch). Provider
  specifics are pure functions in `tm_api::tracker`, so they are unit-tested without a network.
- **The token is a secret.** It is sealed with the `SecretStore` (ADR 0028) and never returned, logged or put in an
  export; the API only says `hasSecret`. A replace without a token keeps the stored one. Baselines and exports do not
  carry tracker data.
- **Outbound requests go through the SSRF guard** of ADR 0028 (public `https` hosts, the vetted address, no redirect,
  no proxy, bounded time and body), with a general `egress::request` that returns the answer. On-premises trackers on
  private addresses need `TM_WEBHOOK_ALLOW_PRIVATE=true`; this is a known limit, not a bypass.
- **Tickets** (`tracker_tickets`) belong to exactly one threat or control (cascade on delete, one ticket each) and
  store the external id, link, status and whether it is done. The target arrives in the body, so it is checked with
  `require_tenant` (new `TenantScope::Control`) and again against the project's threat model in storage.
- **Status comes back by pull and by push.** A sync (button and a ten-minute server job) reads every ticket; an
  inbound webhook `/tracker-hooks/{project}/{token}` reads the one ticket it names. The token is stored as a SHA-256
  hash and compared as a hash; the payload is never trusted for the status, so a forged call can only cause a read.
- **What a done ticket does:** a `planned` control becomes `implemented`. It never becomes `verified` (that needs
  evidence, ADR 0012), never changes a threat or a rating ("no automatic reduction", spec 09). A reopened ticket does not
  revert the control.
- **Not in scope:** other trackers, field mapping beyond title, description, type and tags/labels, attachments,
  comments, creating tickets by AI or MCP, and two-way editing of titles.

## Consequences

- A leaked database dump holds only sealed tokens; with a generated (not configured) key the key sits beside them, as for
  the AI key and webhook secrets.
- A tracker outage never blocks the threat model: errors are on the ticket (`lastError`) and in the sync result.
- Adding a tracker is a new provider in `tm_api::tracker` and one value of the `provider` check.
