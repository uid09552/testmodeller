---
title: Domain model
type: specification
status: draft
tags: [domain, entities]
related: [01-glossary.md, 04-test-generation.md, 05-api.md]
---

# Domain model

```mermaid
erDiagram
  PROJECT ||--o{ COMPONENT : has
  COMPONENT ||--o{ FEATURE : has
  FEATURE ||--o{ MODEL : has
  FEATURE ||--o{ TEST_CASE : owns
  MODEL ||--o{ STATE : contains
  MODEL ||--o{ TRANSITION : contains
  TEST_CASE ||--o{ TEST_STEP : has
  TEST_CASE }o--o{ STATE : assigned_to
  TEST_CASE }o--o{ TRANSITION : assigned_to
  PROJECT ||--o{ PROPOSAL : has
```

## Entities

All entities: `id` (UUID), `name`, `description`, `createdAt`, `updatedAt`, `version`.

**Tags** (ADR 0046): projects, components, features, models, test cases and threat models carry `tags[]`, free-text labels with one rule: at most 20, each at most 40 characters, trimmed, empty ones and duplicates (ignoring case, first spelling wins) dropped, order kept.

- **Project**: `tags[]`; also the IT service of its disaster recovery plan (ADR 0033)
- **Component**: `projectId`, `tags[]`
- **Feature**: `componentId`, `scenarioDescription` (markdown text describing the scenarios), `tags[]`
- **Variable** (of a model): `name`, `type` (boolean|integer|string), `initial?`, `partitions[]?` — equivalence classes of the input domain (`name`, `valid`, integer `min`/`max` or listed `values`); a variable with partitions is a *test parameter*.
- **Model**: `featureId`, `variables[]`, `status` (draft|ready), `tags[]` (metadata, not kept in versions: restoring a version leaves them); a state machine formerly called "scenario"; `layout?`: the editor's presentation (opaque to the backend, kept in versions, duplicates and JSON export), never used by validation, generation or coverage
- **State**: `modelId`, `kind` (normal|initial|final), `sharedState?` (a key linking it to same-key states of other models of the feature, ADR 0030), `position {x,y}`, `requirements[]?` (backlog URLs or short keys such as `REQ-12`; at most 50, each at most 2048 characters; trimmed, blanks and duplicates dropped)
- **Transition** (model step): `modelId`, `from`, `to`, `event`, `guard?`, `action?`, `expected?`, `weight?` (relative likelihood in a random walk; default 1), `requirements[]?` (as for states)
- **TestCase**: `featureId`, `steps[]`, `status`, `priority`, `tags[]`, `origin` (manual|generated|ai), `generatedFromModelId?`, `implementationUrl?`, `backlogUrl?` (http(s), max 2048 chars). A *requirement* is a backlog item identified by its normalised `backlogUrl`, or a tag in a state's or transition's `requirements[]` (compared as trimmed text); there is no separate requirement entity. A tag is covered when a test case is assigned to a tagged element or links the tag as its `backlogUrl`. Each test case also has a stable `number` (shown as `TC-n`) and belongs to a tenant; a tenant holds at most 100,000 test cases ([ADR 0069](../adr/0069-test-case-paging.md)).
- **TestResult**: `testCaseId`, `runId`, `status` (passed|failed|skipped|error), `durationMs?`, `message?`, `executedAt`, `source`. Imported, never edited; one per test case and run. A test case's `lastResult` is its newest by `executedAt` (ties by import time). Deleting the test case deletes its results.
- **TestStep**: `order`, `action`, `expected`
- **Assignment**: links a TestCase to a State or Transition (optionally a test step) of a Model of the same feature
- **Proposal**: `kind`, `payload` (JSON), `status` (pending|accepted|rejected), `rationale`, `source` (LLM id)

## Threat model

A project may have one threat model with its own entities (exposure zones, architecture components, assets, data flows, threats, security controls, security tests). They are described in [09-threat-modeling.md](09-threat-modeling.md). The only links into the entities above are an architecture component's optional `linkedComponentId` / `linkedFeatureId` (same project, cleared when that Component or Feature is deleted). Security tests are not `TestCase`s.

## Disaster recovery

A project is an IT service ([ADR 0033](../adr/0033-project-is-the-it-service.md)). Its plan is stored with it
(`dr_services` shares the project's id, `dr_items` holds the items) and described in
[10-disaster-recovery.md](10-disaster-recovery.md): the profile (owner, criticality, MTPD, RTO, RPO) and the item
kinds element, dependency, business impact, disruption, strategy, runbook (with steps), role, communication rule,
DR test, action item, recovery run, plan version and diagram layout. They link to the entities above only through
the project; "scenario" and "component" are not used there (disruption, element).

## Invariants
- A model has exactly one initial state.
- Transitions reference states of the same model.
- A test case may be assigned to many states/transitions, only within models of its own feature.
- Deleting a model or state/transition removes its assignments, never the test cases.
- Deleting a component/feature requires it to be empty or cascades explicitly.
- Guards/actions use the expression language defined in `04-test-generation.md`.

## Threat model assurance
`EVIDENCE` belongs to a `CONTROL` or a `SECURITY_TEST_RESULT`; a `BASELINE` belongs to a `THREAT_MODEL` and holds an immutable snapshot of it. A `THREAT` gains a residual rating, an acceptance record (approver, date, expiry) and the fields threat source, detection, existing mitigations and confidence. See [09-threat-modeling.md](09-threat-modeling.md#assurance-residual-risk-evidence-acceptance-baselines).
