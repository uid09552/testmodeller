# ADR 0031: AI test-data proposals

Status: accepted (contract change approved with the #43 test data model)

## Context

Variables can carry equivalence partitions (ADR 0026), from which boundary and pairwise test
data is generated. Writing the partitions by hand is the slow part. An LLM can read guards,
actions and descriptions and suggest them.

## Decision

- New proposal kind `test-data`. Request: `kind`, `featureId` and `modelId` (required).
- Payload: `{variables: [{name, partitions: [...]}]}` with the partition shape of ADR 0026.
- Parse time: the whole answer is rejected when a name is not a variable of the model or the
  partitions fail the domain checks (`ModelGraph::apply_partitions`, the same code that runs on
  accept).
- Accept: replaces the partitions of the named variables only, in one transaction, and records
  a model version ("AI proposal accepted"). The reviewer may edit the payload first; it is
  validated again. Rejecting or ignoring a proposal changes nothing (AGENTS.md rule 8).
- Prompt: `ai/prompts/test-data.v1.md`.

## Consequences

Existing partitions of a named variable are replaced, not merged: the proposal shows the full
new set, and the version history keeps the old one.
