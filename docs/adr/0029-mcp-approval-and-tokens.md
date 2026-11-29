---
title: 0029. Enforced approval of MCP accepts, and OAuth tokens on /mcp
type: adr
status: accepted
date: 2026-11-29
tags: [mcp, security, oauth]
related: [0015-api-keys-and-mcp.md, 0024-mcp-stateless-revision.md, ../specification/05-api.md]
---

# 0029. Enforced approval of MCP accepts, and OAuth tokens on /mcp

## Context
AGENTS.md rule 8: AI output is never accepted without the user's approval. Until
now `tm_decide_proposal` relied on the model asking the user first, a convention,
not a guarantee. MCP 2026-07-28 lets a server ask the client's user directly
(`input_required` with `elicitation/create`). ADR 0024 advertised an OAuth
authorization server but `/mcp` accepted only API keys.

## Decision
- **Approval.** For a stateless-revision client that declares `elicitation`,
  `tm_decide_proposal` with `accept` answers `input_required` and a `requestState`
  = `<expiry>.<HMAC>`: the HMAC (key derived from the server's secret key for this
  purpose) covers the proposal id, the payload, the caller (tenant and subject)
  and the expiry (5 minutes). The retry must repeat the same arguments, carry the
  state and an `inputResponses.approve.action` of `accept`. Anything else (declined,
  cancelled, changed arguments, another caller, forged or expired state) is a tool
  error and changes nothing. No new storage: a proposal can be accepted once, which
  bounds a replay of a valid state.
- **Plain behaviour stays** for clients that cannot ask (earlier revisions or no
  `elicitation`) and for rejects, as decided.
- **OAuth tokens.** When OAuth metadata is configured and the API validates JWTs,
  `/mcp` accepts a bearer that is not an API key as an access token, validated like
  the API's tokens but with the audience set to the endpoint's own URL
  (`<TM_PUBLIC_URL>/api/v1/mcp`, RFC 8707). Tenant and role come from the token on
  every call, so a role change takes effect at once. Without the OAuth
  configuration a JWT on `/mcp` is refused as before.
- A token with no `aud` claim now fails an audience check everywhere an audience
  is configured; before, the check passed when the claim was absent.

## Consequences
- The guarantee is against a model acting alone. A hostile client can fake the
  user's confirmation; a client the user trusts to relay prompts is assumed.
- Not done: `Mcp-Param-*` headers, `subscriptions/listen`, per-tenant policy.
- Changing `TM_SECRET_KEY` invalidates approval states in flight; the client asks again.
