---
title: Disaster recovery background (from dra-plan)
type: index
status: reference
tags: [disaster-recovery, dra-plan]
related: [../specification/10-disaster-recovery.md, ../adr/0032-disaster-recovery-module.md, ../dr-merge-todo.md]
---

# Disaster recovery background

The dra-plan project (workflow-driven DR planning and recovery execution) was merged into
TestModeller. What was built is specified in
[10-disaster-recovery.md](../specification/10-disaster-recovery.md). These files are dra-plan's
knowledge base, kept so that the reasoning and the requirements are not lost:

| Folder | Content |
| --- | --- |
| [domain/](domain/) | DR plan model, glossary, scenario catalog, mapping to NIST SP 800-34 and BSI 200-4 |
| [workflows/](workflows/) | The 15-step plan authoring workflow and the recovery execution workflow |
| [requirements/](requirements/) | The 20 requirement sections and their status at merge time |
| [adr/](adr/) | dra-plan's own decisions (Rust backend, hexagonal slices, MCP tools, optional components…) |
| [architecture/](architecture/) | dra-plan's architecture notes (API, backend, MCP, identity) |
| [overview/](overview/) | Vision and open questions |
| [features.md](features.md), [backlog.md](backlog.md) | User journeys and the open items at the time of the merge |

## What was merged and what is still open

Merged: IT services with objectives, elements, dependencies (restore order, single points of
failure, RTO conflicts), business impacts, disruptions and the disruption catalog, strategies with
gap check, runbooks, recovery runs, DR tests, action items, roles, communication rules, readiness,
compliance mapping (NIST SP 800-34, BSI 200-4), handbook (Markdown) with approved versions, audit,
tenancy.

Still open (candidates for follow-up changes): the 15-step guided workflow with gates, scenario
mind map, risk matrix view, recovery validation chain, evidence files, PDF/Word export, ISO 22301 /
27001 mappings, MCP tools, AI suggestions, notification delivery, review reminders, templates per
service type, importing existing dra-plan data (nothing was migrated; the database schemas differ).
