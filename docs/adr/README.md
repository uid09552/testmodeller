---
title: Architecture decision records
type: index
status: active
tags: [adr, index]
related: [0000-template.md]
---

# Architecture decision records

Use [0000-template.md](0000-template.md). Number sequentially.

| ADR | Title | Status |
| --- | --- | --- |
| [0001](0001-tech-stack.md) | Tech stack | Proposed |
| [0002](0002-container-deployment.md) | Container deployment with nginx-hosted frontend | Accepted |
| [0003](0003-ai-chat-on-proposal-endpoints.md) | AI chat panel runs on the existing proposal endpoints | Accepted |
| [0004](0004-explorer-tree-in-nav.md) | The explorer tree lives in the nav bar | Accepted |
| [0005](0005-jwt-auth-and-tenancy.md) | JWT at the edge, tenancy on the project row | Accepted |
| [0006](0006-ai-context-sync.md) | The AI panel syncs its own context to the backend | Superseded by 0008 |
| [0007](0007-ai-provider-from-environment.md) | The AI provider is configured in the environment | Accepted |
| [0008](0008-backend-is-the-only-store.md) | The backend is the only store of models | Accepted |
| [0009](0009-test-result-import.md) | Importing test results: matching by tag, parsing safely | Accepted |
| [0010](0010-editor-layout-is-opaque.md) | The editor's layout is stored with the model, opaque to the backend | Accepted |
| [0011](0011-threat-model-entities-and-security-tests.md) | Threat models have their own entities, and security tests are a separate list | Accepted |
| [0012](0012-residual-risk-and-baselines.md) | Residual risk is entered by the analyst, and baselines are immutable snapshots | Accepted |
| [0013](0013-threat-model-proposals-store.md) | Threat model proposals have their own store and share the job mechanism | Accepted |
| [0014](0014-siemens-ix-design-system.md) | The UI uses the Siemens iX design system | Superseded by 0036 |
| [0015](0015-api-keys-and-mcp.md) | Per-user API keys authenticate an in-process MCP endpoint | Accepted |
| [0016](0016-threats-covered-by-feature-test-cases.md) | Feature test cases can cover threats; security tests convert into them | Accepted |
| [0017](0017-more-generation-strategies.md) | Prime paths, reach-element and weighted random walks as generation criteria | Accepted |
| [0018](0018-upload-scoped-api-keys.md) | Upload-scoped API keys let CI post test results | Accepted |
| [0019](0019-ai-history-retention.md) | AI jobs and decided proposals are deleted after a retention period | Accepted |
| [0020](0020-playwright-export.md) | Playwright test skeletons as an export format | Accepted |
| [0021](0021-requirement-tags.md) | Requirement tags on states and transitions drive generation, coverage and traceability | Accepted |
| [0022](0022-sneak-path-tests.md) | Sneak-path tests for events a state does not allow | Accepted |
| [0023](0023-step-data.md) | Generated steps carry the variable values they start with | Accepted |
| [0024](0024-mcp-stateless-revision.md) | MCP stateless revision 2026-07-28 and OAuth metadata | Accepted |
| [0025](0025-ix-lazy-loader.md) | iX components load lazily through IxModule | Superseded by 0036 |
| [0026](0026-test-data-partitions.md) | Test data from partitions, with boundary and pairwise generation | Accepted |
| [0027](0027-threat-model-list-paging.md) | The large threat model lists are paged | Accepted |
| [0028](0028-signed-webhooks.md) | Signed outbound webhooks with an SSRF guard | Accepted |
| [0029](0029-mcp-approval-and-tokens.md) | Enforced approval of MCP accepts, and OAuth tokens on /mcp | Accepted |
| [0030](0030-shared-state-composition.md) | Models are composed through shared states | Accepted |
| [0032](0032-disaster-recovery-module.md) | Disaster recovery module merged from dra-plan | Accepted |
| [0033](0033-project-is-the-it-service.md) | A project is an IT service | Accepted |
| [0034](0034-dr-assistant.md) | A stateless AI assistant for the disaster recovery guide | Accepted |
| [0035](0035-shared-api-client-and-generated-types.md) | A shared API client and types generated from the OpenAPI contract | Accepted |
| [0036](0036-material-design-system.md) | The UI uses Material Design (Angular Material); supersedes 0014 and 0025 | Accepted |
| [0037](0037-bootstrap-grid-for-layout.md) | Bootstrap's grid aligns boxes on a page; Material stays the design system | Accepted |
| [0038](0038-top-bar-sections-and-contextual-drawer.md) | Sections in the top bar, a drawer that follows the section | Superseded by 0039 |
| [0039](0039-explorer-always-visible-and-global-search.md) | The Explorer is always visible; one global search | Accepted |
| [0040](0040-dr-header-menu-and-guided-tour.md) | Disaster recovery pages as tabs with status circles; the guide as a one-line tour | Accepted |
| [0041](0041-helm-chart-and-release-package.md) | Helm chart in deploy/, published with every version tag | Accepted |
| [0042](0042-phase-stepper-and-quick-links.md) | Phase stepper and quick links instead of a flat tab bar | Accepted |
| [0043](0043-compact-ui-density.md) | Compact UI density: type, spacing, controls, icons | Accepted |
| [0045](0045-mcp-tools-for-tra-and-dr.md) | MCP tools for the threat risk analysis and disaster recovery | Accepted |
| [0046](0046-tags-on-every-element.md) | Tags on every element | Accepted |
| [0047](0047-server-side-threat-table.md) | Server-side threat table: filter, sort, group, lazy loading | Accepted |
| [0048](0048-issue-tracker-tickets.md) | Issue tracker tickets for threats and controls (Jira, Azure DevOps) | Accepted |
| [0049](0049-stride-method-and-matrix.md) | STRIDE per element as an alternative method to TRA | Accepted |
| [0050](0050-stride-walkthrough-and-priority.md) | STRIDE walkthrough per data flow and hand-set priority | Accepted |
| [0051](0051-stride-rules-ai-and-mcp.md) | Rules, AI assistant and MCP tools follow the method | Accepted |
| [0052](0052-requirement-catalogues.md) | Requirement catalogues and benchmarks mapped to a threat model | Accepted |
| [0053](0053-use-cases-and-misuse-view.md) | Use cases and the misuse view | Accepted |
| [0054](0054-control-patterns.md) | Control patterns suggest, a person links | Accepted |
| [0055](0055-architecture-tasks.md) | Architecture tasks from versioned rules, and a type palette | Accepted |
| [0056](0056-architecture-import.md) | Architecture import with a preview | Accepted |
| [0057](0057-drift-detection.md) | Drift detection by comparing a source with the model | Accepted |
| [0058](0058-templates-and-linked-threat-models.md) | Templates and linked threat models | Accepted |
| [0059](0059-iac-architecture-import.md) | Infrastructure-as-code sources for the architecture import | Accepted |
| [0060](0060-management-view-gate-and-security-debt.md) | Management view, pipeline gate and security debt | Accepted |
| [0061](0061-attack-trees.md) | Attack trees on threats | Accepted |
| [0062](0062-release-versions.md) | Release versions on baselines and a change log | Accepted |
| [0063](0063-comments-and-describe-your-service.md) | Comments on threat model items and the describe-your-service entry | Accepted |
| [0064](0064-protocols-in-views.md) | Protocols shown in the diagram, flows table, report and management view | Accepted |
| [0065](0065-protocol-catalogue.md) | Protocol catalogue on data flows | Accepted |
| [0066](0066-services-and-attack-surface.md) | Services on components and the attack surface | Accepted |
| [0067](0067-protocol-aware-stride-rules.md) | Protocol-aware STRIDE rules (ruleset version 3) | Accepted |
| [0068](0068-protocol-prompts-patterns-and-tests.md) | Protocol facts in AI prompts, control patterns and test templates | Accepted |
| [0069](0069-test-case-paging.md) | Test case paging, lazy loading and the 100,000 limit | Accepted |
| [0070](0070-test-centric-view.md) | Test-centric view: column filters, grouping and Azure DevOps links | Accepted |
| [0071](0071-protocols-in-imports-drift-and-gate.md) | Protocols in imports, drift and the gate | Accepted |
| [0072](0072-context-menus-for-quick-edits.md) | Context menus for quick edits | Accepted |
| [0044](0044-disaster-recovery-plan-is-created.md) | A disaster recovery plan is created, not implied | Accepted |
