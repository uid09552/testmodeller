---
title: 0027. The large threat model lists are paged
type: adr
status: accepted
date: 2026-11-28
tags: [api, paging, threat-model]
related: [0019-ai-history-retention.md, ../specification/05-api.md]
---

# 0027. The large threat model lists are paged

> Extended by [ADR 0047](0047-server-side-threat-table.md): the threat list also filters, sorts, groups and pages by offset on the server.

## Context
The lists of threats, controls, security tests and AI proposals of a threat
model were plain arrays with no bound, while every other list of the API was
paged. Proposals in particular grow with every request.

## Decision
- These four lists answer `{items, nextCursor}` and take `limit` (1 to 500,
  default 100) and an opaque `cursor`. A bad limit or cursor is `400`. The cursor
  is the offset of the next item in the list's fixed order, so following it to
  the end visits every item once while the list does not change.
- The other collections (zones, components, assets, flows, baselines, evidence)
  stay plain arrays: they describe the architecture and are read whole.
- The threat model is still loaded as a whole on the server and sliced there;
  paging bounds the response, not the query.
- The frontend client and the MCP tool follow the pages to the end (`list` in
  `ThreatModelApi`; `tm_get_threat_model` up to 500 threats and controls and
  `truncated` beyond that), so their callers still see whole lists.
- This is a breaking change of the contract for these four endpoints; both
  consumers changed with it.

## Consequences
- Retention (ADR 0019) keeps proposals from growing without limit; paging keeps
  one response bounded.
- Offset cursors can skip or repeat an item when the list changes between
  pages; keyset cursors would avoid that at the price of a query per list.
