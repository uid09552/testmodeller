---
title: 0030. Models are composed through shared states
type: adr
status: proposed
date: 2026-11-29
tags: [generation, domain, composition]
related: [0017-more-generation-strategies.md, 0021-requirement-tags.md, 0026-test-data-partitions.md]
---

# 0030. Models are composed through shared states

## Context
A feature often has several models (login, checkout, profile) that meet in the
same situations: after logging in, the user is "Home" in more than one model.
Each model is generated alone, so no test case walks from one model into
another (issue #44; GraphWalker links models through shared vertices).

## Decision
- A state may carry a **shared state key** (`sharedState`, trimmed text, at most
  200 characters, optional). States of different models **of the same feature**
  with the same key are one *junction*. A key may appear on one state per model
  at most.
- **Composition is a graph merge.** `POST /models/{id}/generate` with
  `compose: true` merges the models of the feature that are linked to this one
  through junctions (directly or through other models): states with the same key
  become one state (the one of the model being generated, or the first model in
  creation order), the other models' transitions are rewritten to it, and the
  existing generator runs on the merged graph. Every criterion, `data` and the
  seed work unchanged. The initial state is the one of the model being generated.
- **Variables** are shared by name. The same name with another type or initial
  value in two composed models is `422` (`COMPOSE_VARIABLE_CONFLICT`).
- **Coverage** of a composed run is over the merged graph (states and
  transitions of all composed models). Saved test cases are assigned to the
  elements they cover, each in its own model (assignments already allow any model
  of the test case's feature); the test case is generated from the model asked for.
- **Stale-test checks** replay a test case against one model; a composed test case
  has transitions of several models, so it is tagged `composed` and the check
  skips it. Regenerate to refresh.
- No tenant risk: the models are those of the model's own feature; no id comes
  from the body.
- Not part of this decision: nesting (sub-flows), composing across features,
  guards that read another model's variables beyond the shared names.

## Contract change (needs approval, AGENTS.md rule 6)
- `State` and `StateInput`: optional `sharedState` (string, 1 to 200 characters).
- `GenerationRequest`: optional `compose` (boolean, default false).
- A new validation issue `BAD_SHARED_STATE` (a key twice in one model).
- MCP `tm_generate_test_cases` gets `compose`; `tm_save_model` takes `sharedState`.

## Consequences
- Composed models can grow large; the existing search and path limits bound a run.
- A junction means "the same situation", which the author asserts; the server
  does not check that the models agree on what is allowed in it.
