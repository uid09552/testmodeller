---
title: UI Tour
type: guide
status: active
tags: [guide, ui, screenshots]
created: 2026-09-27
updated: 2026-10-11
related: [plan-authoring, frontend, feature-status]
---

> **Imported from the dra-plan project** (now merged into TestModeller, see ADR 0032). Kept as background and requirements. Where this text says *scenario* or *component/microservice*, TestModeller says *disruption* and *element*; where it names dra-plan's own stack (Angular Material, Keycloak organizations, `/api/v1/services/…`), the TestModeller design in 10-disaster-recovery.md applies.


# UI Tour

A walk through the main screens of the cockpit. The screenshots use a demo tenant with an
**Online Banking** service (four components, eight scenarios, three measures) and four further
services. What is built and what is still open is tracked in feature status.

## Cockpit

The start page shows how ready the tenant is for a disaster: the readiness score, critical gaps,
completed workflow steps, plans that need a review and scenarios that were never tested. **Next
actions** lists the blocking issues of all services, each linked to the workflow step that fixes it.

!Cockpit with readiness score, critical gaps and next actions

The UI follows the system color scheme and can be switched to dark mode in the toolbar.

!Cockpit in dark mode

## IT services

Every IT service has its own DR plan. The list shows the protection requirement, the progress of
the authoring workflow and the status of the current plan version.

!List of IT services with workflow progress

## Service guide

The **Guide** is the one place to enter and edit plan data. It groups the 15 workflow steps of
plan authoring into stages (service and components, business impact, dependencies and RTO/RPO,
scenarios, mitigations, plan and documentation). Each stage shows guiding questions, and the chips
at the top show which stages still have blocking issues.

!Service guide, stage "Dependencies & RTO/RPO"

## Scenarios: mind map and risk matrix

Scenarios are brainstormed in a mind map (service → category → scenario → sub-scenario). Drag a
scenario onto another one to make it a sub-scenario, or onto a category to move it. Accepted
scenarios have a solid border; rejected ones are dashed.

!Scenario mind map

The risk matrix rates likelihood × impact (4 × 4). Drag a scenario into a cell to rate it.

!Risk matrix with rated scenarios

## Measures

A measure (recovery strategy) recovers one component and can cover several scenarios. The gap check
compares its estimated RTO/RPO with the objective (BSI "Soll-Ist-Vergleich"); here the clean-room
rebuild misses the RTO and is flagged as a **gap**. Selected scenarios without a measure are listed
under **Not covered yet**.

!Measures with gap check and implementation status

## Runbooks

Below the measures, the Mitigations stage lists the **runbooks** per DR scenario, one row per
affected component, with step count, critical path and an **Exceeds RTO** warning. A component
without a runbook shows **Create runbook**. Opening a runbook shows its steps grouped into the phases
Activation, Recovery and Reconstitution: drag a step by its handle or use **Move up/down** to reorder,
and right-click (or ⋮, or the context-menu key) to edit, insert or delete. Each step carries its owner
role, prerequisites, expected result, required evidence and approval role; gate issues such as a
missing owner are shown on the step itself.

!Runbook step editor with phases

## Dependencies

The dependency map shows components and their dependencies in restore order (restore from left to
right). Critical dependencies with a longer RTO than the component that needs them are drawn as
**RTO conflicts** (dashed red), and shared critical dependencies are marked as **single points of
failure**.

!Dependency map with an RTO conflict and a single point of failure

## Compliance

The compliance view maps NIST SP 800-34, BSI-Standard 200-4 and IT-Grundschutz requirements to what
to do, the evidence in the tool and the current status. See standards mapping.

!Compliance mapping

## Handbook

The handbook is generated from the structured data: a live draft while you edit, and immutable
versions once a plan is approved. It can be downloaded as Markdown for offline use during a
disaster.

!Generated DR handbook (draft)
