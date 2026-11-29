---
okf_version: "0.2"
title: Disaster recovery knowledge base
description: OKF bundle for implementing disaster recovery planning and the guide in TestModeller - NIST SP 800-34, BSI-Standard 200-4, the guide stages, the data model, rules and dra-plan background.
type: index
status: active
tags: [index, okf, disaster-recovery, nist, bsi, guide]
related: [../guides/disaster-recovery-guide.md, ../../UX_AGENT.md, ../specification/10-disaster-recovery.md, ../adr/0032-disaster-recovery-module.md, ../adr/0033-project-is-the-it-service.md]
created: 2026-11-29
updated: 2026-11-29
---

# Disaster recovery knowledge base

This folder is an **OKF (Open Knowledge Format) v0.2 bundle**: plain Markdown with YAML frontmatter, this
file is the root (`okf_version`), every doc has `title`, `type`, `status` and `tags`, and [log.md](log.md)
records notable changes. Agents and people load it as files. **Start with the documents written for
implementers**, then the imported background.

| Read first | For |
| --- | --- |
| [standards-reference.md](standards-reference.md) | What NIST SP 800-34 Rev. 1 and BSI 200-4 (with DER.4 and CON.3) ask for, and which guide stage, data and check answers each requirement |
| [../guides/disaster-recovery-guide.md](../guides/disaster-recovery-guide.md) | The user guide: plan an IT service stage by stage, check readiness, approve the plan, run a recovery |
| [guide-implementation.md](guide-implementation.md) | How to build or change the guide: stages, routes, data kinds, API, rules, tests, and the traps |

## Background (imported from dra-plan)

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

## Who reads this bundle

- **Implementers and agents:** the `disaster-recovery` skill and the `dr-planner` agent (`.github/`), and Claude
  Code through `AGENTS.md`. For UI work they hand over to the `ux` agent, which follows [UX_AGENT.md](../../UX_AGENT.md).
- **The in-app AI assistant** carries a condensed copy of [standards-reference.md](standards-reference.md) in
  `backend/crates/ai/prompts/dr-system.v1.md`; keep them in step.
- **Users:** the [disaster recovery guide](../guides/disaster-recovery-guide.md) and the screenshots in the
  [documentation home](../index.md#disaster-recovery).

## Conventions

- Frontmatter on every doc: `title`, `type`, `status`, `tags`; `description` and `related` recommended.
- Relative Markdown links (no wiki-links); the imported dra-plan docs had theirs converted to plain text.
- Add a line to [log.md](log.md) when a doc is created or significantly revised.
- Standards text is summarised for design. Check the current official publications before claiming compliance.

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
