---
title: 0033. A project is an IT service
type: adr
status: accepted
date: 2026-11-29
tags: [disaster-recovery, navigation, multi-tenancy]
related: [0032-disaster-recovery-module.md, 0004-explorer-tree-in-nav.md, 0005-jwt-auth-and-tenancy.md, ../specification/10-disaster-recovery.md]
---

# 0033. A project is an IT service

## Context
ADR 0032 gave disaster recovery its own list of IT services next to the projects. Users then had two
places for what is one thing in practice: the system that is modelled, threat-modelled and has to be
recovered. The navigation got long and had no clear home for each tool.

## Decision
- **The project is the IT service.** Models (test cases), the threat model and the disaster recovery
  plan are three views of one project, and appear below it in the tree.
- **One row per project:** `dr_services.id` is the project's id (foreign key, cascade). Tenant, name and
  description come from the project; the row holds owner, criticality and objectives and is made when
  first needed (superseded by [ADR 0044](0044-disaster-recovery-plan-is-created.md): the plan is created explicitly). Standalone services of the earlier design
  are migrated to projects with the same id.
- **API under the project:** `/projects/{id}/dr/…`. The tenant guard covers the project id; every id
  after `dr` is an item of it (storage queries by project id). There is no create, list or delete of
  services: creating and deleting a project does that. `GET /dr/cockpit` lists the tenant's projects
  with their readiness.
- **UI routes** `/disaster-recovery/:projectId/<page>`; each guide stage is a route
  (`…/guide/<stage>`), so the guide can be linked and the browser's back button works. The project
  tree gets a *Disaster recovery* node below each project with the pages as children. The nav bar is
  grouped: workspace (the tree), testing, security, resilience and AI views, settings.

## Consequences
- A project that only has models also appears in the cockpit with a low readiness. That is honest:
  nothing has been planned for it.
- Name and description are edited as the project's; the disaster recovery form no longer has them.
- One tenant boundary (`projects.tenant_id`) for everything; `dr_services.tenant_id` is gone.
