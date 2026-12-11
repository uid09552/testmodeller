---
title: Result trends and flaky tests
type: adr
status: accepted
date: 2026-12-11
tags: [results, api, ui]
related: [0070-test-centric-view.md]
---

# ADR 0073: Result trends and flaky tests

## Context

Imported JUnit and Cucumber results are kept per run (FR-052), but the product only showed the latest result of a test case.
Teams asked whether the suite gets better, which tests are unreliable and whether a model's tests keep passing (#152).

## Decision

`GET /projects/{id}/test-results/trends?runs=` (default 30, at most 100) computes, from the stored results only:

- **runs**, oldest first, with passed, failed, skipped and error counts and a pass rate (skipped results do not count);
- **flaky** test cases: the outcome changes between passing and not passing at least `flakyMinFlips` (2) times from run to
  run in the window; one flip is a regression or a fix. Skipped results are ignored;
- **models**: per model, per run, how many of its assigned test cases have a result and how many passed.

Nothing is stored and no table changes. The project id is in the path, so the tenant guard covers it; the
queries join through the project, so results of other projects never count. The UI shows it as a *Trends* tab with a
run window selector, a chart of the pass rate (also as a table) and the flaky table.

## Consequences

- The window is limited to 100 runs, so the answer stays small and the queries bounded.
- Coverage over time is "tests with a result and passing" per model, not state or transition coverage per run: those need
  the model as it was in each run, which is not stored.
