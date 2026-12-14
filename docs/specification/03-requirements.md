---
title: Requirements
type: specification
status: draft
tags: [requirements, functional, non-functional]
related: [00-overview.md, 05-api.md, 06-ui.md, 07-ai-integration.md]
---

# Requirements

## Functional

### Organization
- FR-001 Create, rename, delete components within a project.
- FR-002 Create, rename, move features between components.
- FR-003 Create models under a feature; edit the feature's scenario description.
- FR-004 Browse and filter by component, feature, tag, status.
- FR-124 Label every element (project, component, feature, model, test case, threat model) with tags; at most 20 per element of at most 40 characters, trimmed and de-duplicated ignoring case; search finds elements by tag; MCP tools and AI proposals read and write them, an AI-proposed tag being part of its proposal (ADR 0046).
- FR-125 The threat table handles 10,000 threats: the server filters (text, status, category, origin, risk level, target, flag, treatment, owner), sorts by any column, counts per group and pages with random access; the table loads rows as they scroll into view, groups them under collapsible headers and remembers filters, grouping, sort and column widths (ADR 0047).
- FR-130 The rules, the threat model assistant and the MCP tools follow the method: ruleset version 2 adds elevation of privilege on internet-facing processes and repudiation by external parties without changing any earlier key; a STRIDE review gets a STRIDE prompt for the assistant; MCP reads the matrix and records not-applicable decisions (ADR 0051).
- FR-131 A tenant keeps requirement catalogues (starter sets for OWASP ASVS, OWASP Top 10, PCI DSS, ISO/IEC 27001 Annex A and IEC 62443, CSV import, benchmarks such as CIS with component types). A threat model maps each item to a status, a note, threats and controls; an item is a gap until a verified control is linked; a report, a CSV export, a per-component-type benchmark view and an MCP read tool show it (ADR 0052). Restricted data raises the rule thresholds like confidential data.
- FR-132 A threat model has use cases (actor, steps, each optionally on a component or data flow). The misuse view lists the flows a use case uses and the threats on each step and flags steps without a threat; drafts can be derived from feature scenarios and are saved only after review (ADR 0053).
- FR-133 Built-in control patterns (for example an API gateway) suggest the open threats of a component they could cover, shown as "suggested as covered". A person links threats one by one; the first link creates a planned control, no rating or status changes, and the diagram marks components with a pattern-based control (ADR 0054).
- FR-134 Versioned architecture rules create tasks per component and flow (a backup for a database, an identity provider for an internet-facing component) that close when the architecture satisfies them or are dismissed with a reason; a searchable palette of component types and product names adds components (ADR 0055).
- FR-135 An architecture can be imported from a Microsoft Threat Modeling Tool `.tm7` file, a JSON list or a CSV list: a preview shows the zones, components and flows that would be created and nothing is saved until the person accepts the proposal they kept (ADR 0056). Infrastructure-as-code and cloud inventory are not covered yet.
- FR-136 A source (`.tm7`, JSON, CSV) can be compared with the threat model: added, removed and changed zones, components and flows are listed as unmodelled changes and kept until the next comparison; a comparison never changes the model (ADR 0057).
- FR-142 Threats, controls, components and flows can be commented on; a comment can be assigned to someone, resolved and reopened, and only its author edits or deletes it (ADR 0063). An architecture can be proposed from a short description of the service by the AI assistant, never accepted without approval.
- FR-143 Data flows show their protocol and transport (encrypted, cleartext, not documented) in the flows table, the diagram, the report and the management view, with cleartext and administrative-protocol crossings of a trust boundary counted; read from the existing protocol and encrypted fields, never changing a rating (ADR 0064).
- FR-144 A data flow names its protocol from a versioned catalogue (or custom text), with port and version; a protocol that contradicts the encrypted-in-transit answer is a warning, and the answer is never set automatically (ADR 0065).
- FR-145 A component exposes services (protocol, port, exposure, authentication, purpose); a flow can name the service it uses; the attack surface lists services by exposure and flags exposed admin or debug services; internet-facing is derived from the services (ADR 0066).
- FR-146 The STRIDE rules (version 3) read a flow's catalogue protocol and a component's services: cleartext across a boundary, administrative protocols, broker, directory, file transfer and stateless protocols, and exposed administrative services become candidates with explanation, never open threats (ADR 0067).
- FR-147 The AI threat prompts (version 2) and the review receive each flow's protocol facts and the services; the assistant can be asked for threats of one flow's protocol or service, and its proposals are saved only on acceptance (ADR 0068).
- FR-148 Control patterns exist for protocols (modern TLS, mutual TLS, SSH, broker authentication, LDAPS, SNMPv3, SMB signing) and cover threats on the flows of a component that use the protocol; security test templates (version 2) name the protocol and port (ADR 0068).
- FR-149 A tenant holds up to 100,000 test cases: the list `GET /test-cases` filters (project, component, feature, model, status, origin, category, polarity, links, text or number), sorts (number, name, status, change) and pages with random access, and answers the number of matches; creating the 100,001st test case is refused with `409`; every test case has a stable number shown as `TC-n` (ADR 0069).
- FR-150 The Test Cases page and the global search load test cases lazily: 100 rows per request as they scroll into view, at most 50 blocks in memory, and the search asks the server instead of reading every model; the model's test case list is paged (ADR 0069).
- FR-152 Imports and drift read protocols: a flow in a `.tm7`, CSV or JSON source carries protocol, port, version, encryption and authentication; infrastructure code gives services and flow protocols from security rules and listeners, guessed from default ports with a warning, previewed before anything is saved; drift lists a changed protocol, port or encryption of a flow and a changed service as `changed` and never edits the model (ADR 0071).
- FR-162 The Test Cases page acts on several test cases at once: a tick column selects rows, and the selection menu (a right click on a ticked row, or the *N selected* button for keyboard and touch) sets the status, adds or removes a tag, moves the cases to a feature of the same project (confirmed) or deletes them with an *Undo* toast, through the same API as the editor; cases that already have the value are skipped and one message counts what changed, was skipped and failed (ADR 0072, ADR 0074).
- FR-161 A daily job queues a `reminder.due` webhook event for each project with risk acceptances ending within 30 days or DR action items past their due date, once a day, with counts only; the same items are in the notifications centre, filtered to the caller's own with `mine` ([ADR 0081](../adr/0081-notifications-centre.md)). Email is not sent (no mail service).
- FR-160 A bell in the top bar opens the notifications centre: acceptances ending, overdue DR actions and waiting proposals of the tenant, each linking to the item, unread first, with live counts, read state per user, keyboard-operable and never by colour alone ([ADR 0081](../adr/0081-notifications-centre.md)).
- FR-159 Screenshots, logs and reports can be attached as evidence to a recovery run (or one step), a DR test and an action item: png, jpg, gif, webp, pdf, txt, log, md, csv and json up to 5 MiB, at most 25 per item and 500 files or 200 MiB per plan; checked against their content, served only as downloads, tenant-checked and audited without names or content; one zip with a checksum manifest exports them ([ADR 0080](../adr/0080-dr-evidence-files.md)).
- FR-158 A project can connect a CI pipeline (GitHub Actions or Azure Pipelines): the latest JUnit or Cucumber artefact is fetched on demand and every ten minutes, imported as runs with their source, the token is stored encrypted and never returned, calls follow the SSRF rules of webhooks and failures are shown on the connection ([ADR 0079](../adr/0079-ci-connection.md)).
- FR-157 The Requirements tab names the STRIDE categories each item of a starter set speaks to, and the disaster recovery compliance check maps seven ISO 22301 clauses next to NIST SP 800-34 and BSI 200-4 ([ADR 0078](../adr/0078-stride-and-iso-22301-mappings.md)).
- FR-156 Every successful change through the API is recorded in an audit log (actor, area, kind of change, kind of entity, id, time; never content or secrets), tenant-scoped; the *Audit log* page filters it by user, area and date and exports CSV. It needs the Admin role ([ADR 0077](../adr/0077-audit-log.md)).
- FR-155 A test case can carry a data table (at most 50 rows and 10 columns) whose columns fill `<column>` placeholders in its steps; *Expand* creates one concrete test case per row, deterministically and without duplicates when repeated; the Gherkin export writes a `Scenario Outline` with its `Examples`, the Playwright skeleton a loop over the rows ([ADR 0076](../adr/0076-test-case-data-tables.md)).
- FR-154 Every table row has a right-click menu (also from the keyboard) with quick edits: status, priority, treatment, duplicate, copy ID and a confirmed delete, through the same API as the editor (ADR 0072).
- FR-153 The pipeline gate has an optional `blockCleartextCrossings` check, off by default; the report lists protocols in use with crossings, cleartext crossings and exposed admin services (ADR 0071).
- FR-151 The Test Cases page is a test-centric view: Excel-style filters per column (Type, Category, Status, Origin, Azure DevOps link, Project, Component, Scenario) with value counts that follow the other filters, grouping by any of them with counts, sorting by ID, Type, Category, Name, Status and Origin, and the backlog and implementation links of each test case with Azure DevOps work items, pull requests and repositories recognised; all on the server so that it works at 100,000 test cases (ADR 0070).
- FR-141 A baseline can mark a release; the model shows what changed since the last release (threats and controls added, removed, changed) and a change log of items created or updated since then, without an author (ADR 0062).
- FR-140 A threat can name the goal it is a way to reach (parent) and how its steps combine (and, or); a read-only tree view shows each goal with its steps and a display-only roll-up of the likelihood that never changes a rating (ADR 0061).
- FR-139 A management view shows open threats by level, the top risks, the trend between baselines and the security debt; a gate call answers pass or fail with the blocking threats for a pipeline; accepted threats are listed as security debt with their lapse date (ADR 0060).
- FR-138 An architecture can also be read from Terraform, CloudFormation (JSON or YAML) and Bicep as a proposal under the same preview and accept rules; resources that are not architecture are skipped with a warning (ADR 0059). Cloud inventory is not covered.
- FR-137 The architecture and controls of a threat model can be saved as a template of the tenant and added to another threat model, where names are created once and controls start as planned; a component can link another threat model of the same tenant and shows its open threats and whether it changed since (ADR 0058).
- FR-128 A STRIDE review has a walkthrough of the data flows, boundary crossings first, with a prompt question per category; each step ends in a threat, "not applicable" with a reason, or "considered, no threat", and the matrix shows and counts it (ADR 0050).
- FR-129 A threat has an optional hand-set priority (high, medium, low) that the threat table filters, sorts and groups by; a STRIDE review asks for it instead of ratings and does not raise the flags that judge ratings (ADR 0050).
- FR-127 A threat model has a method, TRA (default) or STRIDE per element. A STRIDE review shows a matrix of every component and data flow against the categories that apply to its kind, with each cell not considered, candidate, open, mitigated or not applicable (a decision with a reason), a coverage count and a CSV export; it hides ratings and risk views without deleting them (ADR 0049).
- FR-126 Connect a project to Jira (Cloud with API token, Data Center with personal access token) or Azure DevOps (personal access token); create a ticket for a threat or a control, keep its status in step by sync and by inbound webhook, and set a planned control to implemented when its ticket is done, never verified and never a rating (ADR 0048).
- FR-005 Create, edit, delete test cases manually within a feature.
- FR-006 Assign test cases to model states and transitions (steps); view assigned test cases per state/transition.
- FR-007 Export and import project data.

### Model editing
- FR-010 Graphical editor to add/move/delete states and transitions.
- FR-011 Set event, guard, action and expected result on transitions.
- FR-012 Validate model live (single initial state, reachability, dead ends) and show issues.
- FR-013 Undo/redo in the editor.
- FR-014 Version history of models with restore, and a comparison of two versions (added, removed and changed states, transitions and variables).

### Test generation
- FR-020 Generate test cases for a model by selecting a coverage criterion.
- FR-021 Generation is deterministic for given model, criterion, seed.
- FR-022 Show coverage achieved per model, feature and component.
- FR-023 Regenerate and diff against existing test cases.
- FR-029 Tag states and transitions with requirements (backlog URLs or short keys); the `requirement` criterion generates one path per tag; coverage and traceability report which tags no test case covers.
- FR-024 Export test cases as JSON, CSV, Gherkin, or a Playwright test skeleton (one `.spec.ts`; each test title carries the `@tm-<id>` tag so imported results match; steps are `test.step` stubs to implement).

### Traceability
- FR-025 A test case has an optional implementation link and an optional backlog item link, each a full http(s) URL stored as its own field.
- FR-026 A backlog item (the requirement, identified by its URL) is traced to its test cases, their assigned states and transitions, models, features and components, and implementation links; URLs differing only by trailing slash, fragment or host case are one item.
- FR-027 Identify traceability gaps: test cases without a backlog link, test cases without an implementation link, and backlog items whose test cases cover no model element.
- FR-028 Show the trace as a filterable, searchable matrix and export it as CSV; only data of the caller's tenant and project is included.

### Test results
- FR-050 Import JUnit XML and Cucumber JSON result files for a project; reject malformed, unknown-format or oversized files (10 MB) without recording anything.
- FR-051 Match each result to a test case of the project by its `@tm-<id>` tag, otherwise by exact unique name; report recorded, duplicate, unmatched and ambiguous results. Gherkin and CSV exports carry the tag.
- FR-052 Keep every imported result with its run; the latest by execution time is the test case's result. Re-importing the same file records nothing new.
- FR-053 Show the latest result on test cases, in lists and on state chips with a text label, and count passing covered elements in coverage. Results never cross tenants or projects.

### Search
- FR-120 A global search (Ctrl+K, and a button in the top bar) finds pages, projects, components, features, test models, threat models, disaster recovery pages and test cases, ranked, with the matched letters shown.
- FR-121 The search ignores case and accents, needs every word in any order, and tolerates an abbreviation and one typo.
- FR-122 A kind prefix (`testcase:`, `model:`, `dr:` …) limits the search to one kind; the search proposes the kinds that have matches, with counts, and completes a started prefix.
- FR-123 Opening a result goes to it: models in the editor, test cases in their Gherkin editor, projects, components and features selected in the Explorer.

### AI proposals
- FR-030 Propose models from a feature's scenario description or a textual requirement.
- FR-031 Propose missing states/transitions for an existing model.
- FR-032 Propose additional test cases (edge/negative) for a model.
- FR-033 Review UI: accept, edit, reject each proposal in the cards of the AI chat (model editor, threat model, disaster recovery guide); accepted ones become entities.
- FR-034 Proposals show rationale and are labelled as AI-origin.

### Threat modeling
See [09-threat-modeling.md](09-threat-modeling.md).
- FR-060 Offer a "Threat Modeling" navigation item opening a per-project workspace; a project has at most one threat model, created explicitly, with scope, objectives, assumptions and exclusions.
- FR-061 Register architecture components with a type from a fixed taxonomy, owner, technology, criticality, internet exposure, zone and an optional link to a Component or Feature of the same project.
- FR-062 Define exposure zones with a kind and a trust level 0–4.
- FR-063 Register assets (category, owner, C/I/A requirement, personal data) as independent entities linked to any number of components and flows.
- FR-064 Register data flows between components (relationship, protocol, authentication, encryption, assets); several flows may join the same pair.
- FR-065 Compute trust-boundary crossings of flows from zone trust levels on every read.
- FR-066 Warn about missing information (no zone, no owner, internet-facing without flow, undocumented authentication or encryption on a crossing, unlinked asset).
- FR-067 Edit the architecture on a data-flow diagram with zone regions, crossing markers and a threat overlay; persist its layout as presentation only.
- FR-068 Record threats (STRIDE category, scenario, targets, assets) with display ids and the lifecycle candidate → open → mitigated/accepted/dismissed.
- FR-069 Suggest candidate threats from versioned STRIDE rules, explain each match, never re-suggest a rule match on the same target, and require a user to confirm a candidate.
- FR-070 Rate inherent and current risk as likelihood × impact on a 5 × 5 matrix with configurable thresholds; never lower a rating automatically.
- FR-071 Record risk treatment, owner, due date and acceptance with rationale and approver; show the matrix and register and export the register as CSV.
- FR-072 Maintain a security control catalog linked to threats and components, create controls from rule recommendations, and flag threats without (implemented) controls.
- FR-073 Keep security tests as a separate list per threat model with steps, threats, controls, type and status.
- FR-074 Generate draft security tests from threats and controls with versioned templates, without duplicates; mark generated tests stale when their threat or control link goes away.
- FR-075 Record manual results of security tests and export the filtered list as CSV and Gherkin.
- FR-076 Summarise the threat model: counts, crossings, threats by status and level, matrix, verified controls, threats without controls, controls without tests.
- FR-077 Rate a residual risk per threat (likelihood × impact, analyst-entered, never derived); flag a residual above the current rating and a residual below it without a verified control; offer inherent, current and residual views of the matrix and register. (`residual-risk`)
- FR-078 Attach evidence (kind, title, link or note, date, reviewer) to controls and security test results; a control becomes verified only with evidence, and loses it again when its last evidence is deleted. (`control-evidence`)
- FR-079 Record a review-by date for verified controls and flag overdue verification. (`control-evidence`)
- FR-080 Record risk acceptance with rationale, approver, date and a mandatory expiry of at most 3 years; an expired acceptance reads as open with a flag; list acceptances expiring within 30 days. (`risk-acceptance-governance`)
- FR-081 Freeze the threat model as a named immutable baseline, open it read-only, compare it with the live model and delete it. (`threat-model-baselines`)
- FR-082 Produce an assessment report (live or baseline) with a sign-off block and export it as Markdown (no PDF or print export). (`tra-report`)
- FR-083 Show completeness findings on the Overview as a list, not a score. (`tra-report`)
- FR-084 Record threat source, detection, existing mitigations and confidence on threats, classification, location, retention and encryption at rest on assets, data classification, authorization model and entry-point on flows; warn when sensitive data flows towards a less trusted zone. (`threat-model-detail-fields`)
- FR-085 Request AI proposals for a threat model (architecture, threats, ratings, controls, security tests, review) as an asynchronous job; refused without a provider or without AI enabled for the threat model. (`threat-model-ai-proposals`)
- FR-086 Validate AI output against the domain rules with one bounded retry, accept or reject proposals individually (editing allowed), revalidating on accept; accepting a rating changes only that rating. (`threat-model-ai-proposals`)
- FR-087 Mark entities created from AI proposals with origin `ai` and the model id, and keep pending proposals out of counts and matrices. (`threat-model-ai-proposals`)
- FR-088 Offer a chat panel in the threat model workspace with kind inference, focus on a selected entity, proposal cards and clear error and disabled states. (`threat-model-ai-chat`)
- FR-089 Keep AI assistance off per threat model until enabled, show and cap the context sent, treat model text as data, forbid AI from verifying controls, adding evidence, accepting or dismissing risks, setting treatments or thresholds and deleting anything, and respect budgets and rate limits. (`threat-model-ai-safeguards`)
- FR-093 Let a feature test case cover threats of its project's threat model, show the covering test cases on each threat, and raise the threat's `failing-test` flag when one of them last failed.
- FR-094 Convert a security test into a feature test case of the same project that covers the same threats, and mark the security test obsolete.

### Disaster recovery
See [10-disaster-recovery.md](10-disaster-recovery.md) and [openapi-dr.yaml](openapi-dr.yaml).
- FR-100 Treat a project as an IT service: its disaster recovery plan lives below it, in its tenant, and appears as a *Disaster recovery* node with pages in the project tree.
- FR-101 Keep owner, criticality, MTPD, RTO and RPO of the IT service; reject an RTO above the MTPD, and objectives of the service below an element's.
- FR-102 Record business impacts per process, kind of damage and outage duration; show them as a matrix and suggest the MTPD.
- FR-103 Manage elements with their own objectives and dependencies between elements or on named outside parties; analyse restore order, single points of failure and RTO conflicts.
- FR-104 Draw the elements and dependencies as a diagram whose nodes can be dragged, connected and added, with positions saved per IT service and full keyboard operation.
- FR-105 Manage disruptions (category, likelihood, impact, decision) and offer a catalog of common disruptions.
- FR-106 Manage recovery strategies and compare their estimated recovery time and data loss with the objectives.
- FR-107 Manage runbooks of ordered steps by phase (activation, recovery, reconstitution) with owner role and expected result.
- FR-108 Declare a recovery run from a runbook on a snapshot of its steps; move steps through the permitted states with a reason for failed and skipped; close it with lessons learned; record who and when; detect concurrent edits.
- FR-109 Manage DR tests with measured recovery time and data loss, action items with owner and due date, roles with deputies and escalation levels, and communication rules.
- FR-110 Compute a readiness score and its gaps per IT service, and show the readiness of all projects of the tenant on the Explorer page.
- FR-111 Map the plan against NIST SP 800-34 Rev. 1 and BSI 200-4 requirements and show met, partial or open.
- FR-112 Generate the plan as Markdown and freeze it as numbered, approved versions; approval needs objectives and an approved runbook.
- FR-113 Guide the owner through eight stages with questions, forms, completion from the data and a route per stage.
- FR-114 Let an AI assistant draft items for each guide stage from the standards and the plan; it decides nothing, never refers to ids, stores nothing, and each proposal is accepted or rejected by the user (see [07-ai-integration.md](07-ai-integration.md#disaster-recovery-assistant)).
- FR-115 Record an audit trail of changes and recovery actions (who, what kind, which id, when) without plan content, and never store secrets in plans.
- FR-117 Create the disaster recovery plan of a project explicitly (a new project has none), show its row in the tree and its readiness only when it exists, and delete it with everything in it after a confirmation.
- FR-116 Check every id of a disaster recovery request against the caller's tenant and against the same project, and cap the items per kind.

### Authentication and tenancy
See [08-usermanagement.md](08-usermanagement.md).
- FR-040 Validate a JWT on every request unless `--dev-mode` is set.
- FR-041 Read the token from the `Authorization: Bearer` header.
- FR-042 Verify the signature against a JWKS fetched from a configurable well-known URL.
- FR-043 Take the tenant from a configurable, possibly nested claim (default `tenant`); reject a token without one.
- FR-044 Scope every read and write to the caller's tenant.
- FR-045 Allow `GET` for the `User` role; require `Editor` (or `Admin`) for every mutating method; only `Admin` reads the audit log (FR-156).
- FR-046 Offer logout from the user profile in the top-right corner.
- FR-047 Perform the OIDC handshake in an APISIX gateway that forwards to the UI and the backend.
- FR-048 Never expose a token to the SPA.
- FR-090 Let a user create, list and revoke personal API keys in Settings; show a key once and store only its hash.
- FR-091 Offer an MCP endpoint, authenticated by API key, whose tools run as the key's tenant and role through the API's own checks.
- FR-096 Offer MCP tools to read, create and change the threat model and the disaster recovery plan of a project, within the key's tenant and role; approving plan versions, recovery runs and deleting a plan or threat model are not available through MCP.
- FR-098 Deleting a test case needs no confirmation: it is deleted at once and the user can undo it (a toast with *Undo*); restoring brings it back with its id, number, assignments, threat links and results within 15 minutes and only for the tenant that deleted it ([ADR 0074](../adr/0074-undo-for-test-case-deletes.md)). Deletes that cannot be undone keep their confirmation.
- FR-099 Save the filters, grouping and sort of the threats, test cases and disaster recovery lists as named views of a project, shared with the tenant and stored on the server; apply, update, rename and delete them. Applying a view changes no data ([ADR 0075](../adr/0075-saved-views.md)).
- FR-092 Show a copyable VS Code MCP configuration in Settings.
- FR-097 Show the trends of a project's stored test results: pass rate per run, flaky tests (the outcome changes between passing and not passing at least twice) and results per model, over a selectable number of the newest runs. Computed from the stored runs, nothing new is stored ([ADR 0073](../adr/0073-result-trends.md)).
- FR-095 Let a user create a key that can only upload the test results of one project, so a CI pipeline can post results without a user session.

## Non-functional
- NFR-001 Generate tests for a 200-state model in under 2 s.
- NFR-002 API p95 latency under 200 ms excluding AI calls.
- NFR-003 LLM provider configurable; no data sent without configuration.
- NFR-004 WCAG 2.1 AA for UI (editor offers keyboard alternative: the table view and the canvas keyboard shortcuts, see 06-ui.md). axe-core runs in the component specs of the shared components, the trees, the item tables and the AG Grid tables (threats and test cases, with rows shown, ticked and grouped); a manual screen reader pass follows [accessibility-audit.md](../guides/accessibility-audit.md).
- NFR-005 All API input validated; secrets never logged.
- NFR-006 Optimistic concurrency via `version` on updates.
- NFR-007 Tenant separation is enforced server-side; a request can never read or
  write another tenant's data, whatever ids it supplies.
