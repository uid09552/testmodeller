---
title: Tags on every element
type: adr
status: accepted
tags: [tags, search, api, mcp]
related: [0021-requirement-tags.md, 0033-project-is-the-it-service.md, 0039-explorer-always-visible-and-global-search.md]
---

# ADR 0046: Tags on every element

## Context

Test cases and features have had a `tags` array since the first schema, but projects, components, models and
threat models could not be labelled, so a team could not mark "payments", "release-2" or "regulated" across
the tree and find it again. The search found test-case tags only.

## Decision

- Every element kind carries `tags`: project (which is also the IT service of the disaster recovery plan,
  ADR 0033), component, feature, model, test case and threat model. The field keeps the name `tags` that
  features and test cases already use, so nothing existing changes; the UI calls them **labels**.
- Rules, the same everywhere: at most 20 tags, each 1 to 40 characters after trimming; empty and duplicate
  tags (compared ignoring case) are dropped, the first spelling wins; order is kept.
- On update an omitted `tags` keeps the stored tags; an empty array clears them.
- Search finds tags on every kind: the in-app search dialog gets a `label:` kind prefix (`tag:` is an alias) and
  matches tags as keywords of the element; `GET /search` matches them with the name.
- MCP tools and the AI assistants read and write `tags`; an AI-proposed tag is a proposal until accepted
  (AGENTS.md rule 8).
- Not in this change: filtering lists by tag (`?tag=`), a tag catalogue with colours.

## Consequences

- A migration adds `tags text[]` to four tables. Existing rows get `{}`.
- Tags are not secret and not tenant-scoped by themselves: they live on rows the tenant guard already protects,
  and add no new id, so no new cross-tenant check is needed (AGENTS.md rule 10).
