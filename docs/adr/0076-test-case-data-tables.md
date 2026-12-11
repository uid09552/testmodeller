---
title: Data tables on test cases
type: adr
status: accepted
date: 2026-12-11
tags: [test-cases, generation, export, api]
related: [0020-playwright-export.md]
---

# ADR 0076: Data tables on test cases

## Context

A test case could not carry a table of values, so the same flow with ten users was ten copied test cases (#153).

## Decision

- `TestCase.dataTable` (`columns`, `rows`) stored as JSON in `test_cases.data_table` (migration 0041), limits 50 rows and
  10 columns, validated by the domain (`DataTable::validate`) on create, replace and import.
- `PUT` replaces the whole test case, so an absent `dataTable` clears it, like the steps.
- `POST /test-cases/{id}/expand` expands with `TestCaseData::expand` (pure, deterministic) and creates the copies in the
  same feature. Repeating it adds nothing (same name is skipped).
- Gherkin: `Scenario Outline` and `Examples`. Playwright: a loop over the rows with a `fill` helper. Both only for a
  valid table.
- The table is on the **test case**, not on the model: model generation produces a path, not values.

## Consequences

- The expanded copies are ordinary test cases (they can be edited, deleted, get results). Editing the table later and
  expanding again adds the new rows only; copies of removed rows stay until deleted.
- The editor shows the table as text with `|` between cells (`| user | pw |`), like a Gherkin table.
