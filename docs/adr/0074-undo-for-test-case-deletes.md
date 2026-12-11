---
title: Undo for test case deletes
type: adr
status: accepted
date: 2026-12-11
tags: [ux, api, storage]
related: [0072-context-menus-for-quick-edits.md, ../../DESIGN.md]
---

# ADR 0074: Undo for test case deletes

## Context

Every delete asked for a confirmation and was then final (#144). A confirmation before each delete trains people to
click through it, and a wrong delete of a test case lost its results too.

## Decision

- Deleting a **test case** (one, or the ticked ones of the selection menu) runs at once, with no confirmation, and shows a
  toast with *Undo*.
- The server keeps a copy in a `trash` table (the row, assignments, threat links and results as JSON, with the tenant) for 15
  minutes; copies are removed whenever a test case is deleted. `POST /trash/{id}/restore` puts it back **with the same id and
  number**, only for the tenant that deleted it (`404` for anything else, `409` if the feature is gone). Links to things
  deleted meanwhile are left out.
- The tenant guard does not resolve `/trash/…` (the row is gone); storage compares the tenant of the copy with the caller's.
- Everything else (models, features, components, projects, threat and DR rows) keeps its confirmation: restoring them needs
  their children and links to be copied too, which is not done yet. The rule in DESIGN.md: only a delete that can be
  restored with its ids may skip the confirmation.

## Consequences

- A test case that a security test was converted into loses that link when deleted (the database sets it to null); it is not
  restored.
- One more table, no change to the queries of test cases.
