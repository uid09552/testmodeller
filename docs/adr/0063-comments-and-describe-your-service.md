---
title: Comments on threat model items and the describe-your-service entry
type: adr
status: accepted
date: 2026-12-06
tags: [threat-model, collaboration, comments]
related: [0062-release-versions.md, ../specification/09-threat-modeling.md]
---

# ADR 0063: Comments on threat model items and the describe-your-service entry

## Context

Issue #111. Threat modeling is a social activity: reviewers need to comment, ask someone to look, and see what is still open.

## Decision

- **Comments** on a threat, control, component or flow, stored per threat model (`tm_comments`, one foreign key per kind with
  `ON DELETE CASCADE`, so a comment goes with its item). Text 1 to 4000 characters, at most 200 per item.
- A comment has an optional **assignee** (a name, "please review") and can be **resolved** and reopened, recording who and when.
  Only the author edits the text or deletes a comment; anyone who may write (`Editor`) can assign, resolve or reopen.
  Comments never change a threat, rating or status.
- Under `/threat-models/{id}` (tenant guard); the target id in the body is checked by storage against the same threat model, so an item of
  another model or tenant is `404`.
- **Stale edits** already exist: a write with an old version is `412` and the page says "Someone else changed this in the meantime. Reload
  and try again." No presence indicator was added; it would need a live channel the server does not have.
- **Describe your service** uses the existing AI proposal call (`tm-architecture`) with the person's description as the prompt; the proposal
  waits for accept or reject like every AI proposal (rule 8). No contract change.

## Out of scope

Mentions and notification delivery; live presence.
