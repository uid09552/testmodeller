---
title: Threat modeling
type: specification
status: draft
tags: [threat-modeling, security, risk, stride]
related: [02-domain-model.md, 03-requirements.md, 05-api.md, 06-ui.md, ../adr/0011-threat-model-entities-and-security-tests.md, ../adr/0012-residual-risk-and-baselines.md]
---

# Threat modeling

Each project can have one **threat model**: the architecture being built, what can go wrong with it, how serious that is, what is done about it, and security tests that check it. It answers five questions:

1. What are we building? — architecture components, data flows, exposure zones, assets.
2. What can go wrong? — threats (STRIDE), manual or suggested by rules.
3. How serious is it? — likelihood × impact, inherent and current.
4. What do we do about it? — treatment and security controls.
5. Did it work? — security tests and their results.

A **threat** is a potential attack scenario; its **risk** is the likelihood and impact of that scenario; a **control** is a measure that prevents, detects or corrects it. They are separate records.

Requirements: FR-060 to FR-076 in [03-requirements.md](03-requirements.md). API: tag `ThreatModel` in [openapi.yaml](openapi.yaml). Decision: [ADR 0011](../adr/0011-threat-model-entities-and-security-tests.md).

## Entities

```mermaid
erDiagram
  PROJECT ||--o| THREAT_MODEL : has
  THREAT_MODEL ||--o{ ZONE : has
  THREAT_MODEL ||--o{ ARCH_COMPONENT : has
  THREAT_MODEL ||--o{ ASSET : has
  THREAT_MODEL ||--o{ FLOW : has
  THREAT_MODEL ||--o{ THREAT : has
  THREAT_MODEL ||--o{ CONTROL : has
  THREAT_MODEL ||--o{ SECURITY_TEST : has
  ZONE |o--o{ ARCH_COMPONENT : contains
  ARCH_COMPONENT ||--o{ FLOW : "source/target"
  ASSET }o--o{ ARCH_COMPONENT : "handled by"
  ASSET }o--o{ FLOW : "carried by"
  THREAT }o--o{ ARCH_COMPONENT : targets
  THREAT }o--o{ FLOW : targets
  THREAT }o--o{ ASSET : affects
  THREAT }o--o{ CONTROL : "addressed by"
  CONTROL }o--o{ ARCH_COMPONENT : "applies to"
  SECURITY_TEST }o--o{ THREAT : verifies
  SECURITY_TEST }o--o{ CONTROL : verifies
  SECURITY_TEST ||--o{ SECURITY_TEST_RESULT : has
  ARCH_COMPONENT }o--o| COMPONENT : "optionally linked"
  ARCH_COMPONENT }o--o| FEATURE : "optionally linked"
```

All entities carry `id`, `version`, `createdAt`, `updatedAt`. Names of zones, architecture components and assets are unique within a threat model. Threats, controls and security tests have display ids `THR-n`, `CTL-n`, `SEC-n`, numbered per threat model and never reused.

- **Threat model**: one per project; `name`, `scope`, `objectives`, `assumptions`, `exclusions` (markdown), risk `thresholds`, diagram `layout` (opaque, own `layoutVersion`). Deleting the project deletes it and everything in it.
- **Exposure zone**: `kind` (internet, partner, dmz, internal, restricted-data, management, identity, cicd, third-party, other), `trustLevel` 0 (untrusted) … 4 (most trusted). Deleting a zone leaves its components without a zone.
- **Architecture component**: `type` (taxonomy below), `owner`, `technology`, `criticality` (low…critical), `internetFacing`, `zoneId?`, `linkedComponentId?` / `linkedFeatureId?` (same project; cleared when that Component/Feature is deleted), `assetIds`. Deleting it deletes the flows that start or end at it. Not the same thing as a project's *Component* (see the glossary).
- **Asset**: `category`, `owner`, `confidentiality` / `integrity` / `availability` (low, medium, high), `personalData`. Independent of components; linked to any number of components and flows.
- **Data flow**: `sourceId`, `targetId` (components of the same threat model), `relationship`, `label`, `protocol`, `bidirectional`, `authentication` (`none`, `unknown` — the default — or a free-text method), `encrypted` (yes, no, unknown), `assetIds`. Several flows may join the same pair.
- **Threat**: `title`, STRIDE `category`, `scenario`, `attackerObjective`, `preconditions`, `consequences`, `targets` (≥ 1 component or flow), `assetIds`, `controlIds`, `status`, `origin` (manual, rule), risk fields (below), and for rule threats an `explanation`.
- **Security control**: `type` (preventive, detective, corrective, compensating), `category` (identity-access, data-protection, application-network, detection-response, secure-development), `status` (planned, implemented, verified; `verifiedAt` is set when it becomes verified), `owner`, `acceptanceCriteria`, `componentIds`, `threatIds`.
- **Security test**: `title`, `objective`, `preconditions[]`, `steps[]` (action, expected), `type`, `status` (draft, ready, obsolete), `origin` (manual, generated), `threatIds` (≥ 1 on input), `controlIds`, and for generated tests the template id and version. Results: `outcome` (passed, failed, not-run), `note`, `executedAt`.

### Component type taxonomy

| Layer | Types |
| --- | --- |
| client | web-frontend, mobile-app, desktop-client, browser-extension |
| integration | api-gateway, api, message-broker, webhook, external-connector |
| logic | service, worker, scheduler, serverless-function |
| data | relational-database, object-storage, cache, search-index, file-store, backup |
| identity-security | identity-provider, authorization-service, secrets-manager, key-management, audit-service |
| platform | cloud-service, container-platform, cicd-pipeline, third-party-saas, library |
| external | human-user, external-system |

### Flow relationships
calls, sends-data, reads-writes, authenticates-through, trusts, depends-on, runs-on, publishes-subscribes, replicates-backs-up, deploys.

## Computed on read

Nothing below is stored or accepted as input; it is derived from the threat model each time it is read.

The threat list is filtered, sorted and grouped on these computed values, on the server, before it is paged ([ADR 0047](../adr/0047-server-side-threat-table.md)).

### Trust-boundary crossing
A flow crosses a trust boundary when

- both endpoints have a zone, the zones differ and their trust levels differ, or
- exactly one endpoint has a zone.

Two different zones with the same trust level are not a crossing; nor are two components without a zone. `direction` is `into-more-trusted` when the target's trust level is higher than the source's, `into-less-trusted` when lower; a component without a zone counts as trust level 0 for the direction. `fromTrust` / `toTrust` are the endpoints' levels (null without a zone).

### Warnings
| Code | On | When | Message |
| --- | --- | --- | --- |
| `NO_ZONE` | component | it has no zone | no exposure zone assigned |
| `NO_OWNER` | component | owner is empty | no owner |
| `INTERNET_FACING_NO_FLOW` | component | internet-facing and no flow starts or ends at it | internet-facing but no data flow documented |
| `CROSSING_AUTH_UNDOCUMENTED` | flow | crosses a boundary and authentication is `unknown` | authentication not documented |
| `CROSSING_ENCRYPTION_UNDOCUMENTED` | flow | crosses a boundary and encryption is `unknown` | encryption in transit not documented |
| `ASSET_UNLINKED` | asset | linked to no component and no flow | not linked to any component or flow |

### Risk score and level
A rating is a likelihood (1 rare, 2 unlikely, 3 possible, 4 likely, 5 almost certain) and an impact (1 negligible, 2 minor, 3 moderate, 4 major, 5 severe); its score is likelihood × impact. Each threat has an optional **inherent** rating (before controls) and an optional **current** rating (with the controls that exist). A missing rating is "not assessed", never a default.

Thresholds map scores to levels; the default is Low 1–4, Moderate 5–9, High 10–16, Critical 17–25. A threshold set must contain each of the four levels once, in ascending order, covering 1–25 without a gap or overlap; anything else is rejected with `422`. A change reclassifies every threat at once.

**No automatic reduction.** The current rating is the analyst's judgement. Linking a control or changing its status never changes a rating. This holds for control patterns too: accepting a pattern suggestion only links the threat to the pattern's control.

### Threat flags
| Flag | When |
| --- | --- |
| `no-control` | status open and no linked control |
| `planned-controls-only` | status open, at least one linked control, all of them planned |
| `unsupported-reduction` | both ratings set, current score below inherent score, and no linked control is implemented or verified |
| `overdue` | status open and the due date is before today (UTC) |
| `failing-test` | a linked security test's latest result is failed, or a feature test case that covers the threat has a latest imported result of failed or error |

### Stale generated tests
A generated test is stale, with the first matching reason, when

1. it links no threat any more — `no threat`;
2. the threat it was generated for is dismissed — `threat dismissed`;
3. the control it was generated for is no longer linked to that threat (or was deleted) — `control unlinked: CTL-n` (or `control unlinked` if the control is gone).

Stale tests are never changed or deleted automatically. Manual tests are never stale.

## Threat lifecycle

`candidate → open → mitigated | accepted | dismissed`, with these rules (violations are `422`):

- Only rules create candidates; a manual threat starts open. A threat cannot return to candidate.
- `dismissed` requires a non-empty `dismissReason`.
- `accepted` requires treatment `accept`; setting treatment `accept` requires `acceptanceRationale` and `acceptedBy` and sets the status to accepted. Changing the treatment away from `accept` returns an accepted threat to open.
- Treatment: undecided (default), mitigate, avoid, transfer, accept; plus `riskOwner` and optional `dueDate`.

## STRIDE rules (ruleset version 3)

`POST /threat-models/{id}/threats/suggest` applies every rule to the current architecture. Each match has a **rule key** `<ruleId>:<component|flow>:<targetId>`. A match whose key was ever used in this threat model is skipped — including when its threat was dismissed or deleted — so a rule suggests a threat for a target at most once. New matches become **candidates** (status candidate, origin rule); they are not open threats and are not counted as such until a user confirms them.

Every candidate records an explanation: rule id, version and name, the **facts** that matched, the **missing information** that would confirm or dismiss it, the **recommended controls**, and the reminder that a control not being documented is a question to check, not a finding.

| Rule | Category | Target | Matches when | Missing information | Recommended controls |
| --- | --- | --- | --- | --- | --- |
| `SPOOF-BOUNDARY-AUTH` | spoofing | flow | crosses into a more trusted zone and authentication is `none` or `unknown` | document the authentication method to confirm or dismiss | service authentication; authorization at the receiving component |
| `INFO-BOUNDARY-ENCRYPTION` | information-disclosure | flow | crosses a boundary, encryption is `no` or `unknown`, and a linked asset has high confidentiality | document encryption in transit to confirm or dismiss | encryption in transit (TLS); message-level encryption for sensitive fields |
| `INFO-PUBLIC-SENSITIVE` | information-disclosure | component | internet-facing and a linked asset has high confidentiality | document the authorization policy to confirm or dismiss | object-level authorization; tenant isolation; access logging and alerting |
| `TAMPER-DATASTORE` | tampering | component | in the data layer and a linked asset has high integrity | document write access and integrity protection to confirm or dismiss | least-privilege write access; integrity checks; protected backups |
| `SPOOF-IDP` | spoofing | component | type identity-provider and the target of `authenticates-through` flows from two or more components | document how the identity provider is protected to confirm or dismiss | MFA for administrators; signing-key rotation; monitoring of authentication anomalies |
| `TAMPER-CICD` | tampering | component | type cicd-pipeline and the source of a `deploys` flow | document build integrity and deployment approvals to confirm or dismiss | signed build artifacts; protected branches and deployment approvals; secret scanning |
| `DOS-PUBLIC` | denial-of-service | component | internet-facing | document rate limits and capacity to confirm or dismiss | rate limiting and quotas; CDN or WAF in front |
| `EOP-PUBLIC-PROCESS` | elevation-of-privilege | component | internet-facing and the type runs code (a process in the STRIDE sense) | document how roles and permissions are checked to confirm or dismiss | authorization on every request; least-privilege runtime identity; separation of administrative functions |
| `REPUD-EXTERNAL` | repudiation | component | a human user, external system or third-party SaaS that is the source of a flow | document how actions of the external party are logged or signed to confirm or dismiss | audit logging of external requests; signed requests or receipts |
| `REPUD-AUDIT` | repudiation | component | criticality high or critical and no `sends-data` flow from it to an audit-service component | document audit logging to confirm or dismiss | audit logging of security-relevant actions |
| `INFO-PROTO-CLEARTEXT` | information-disclosure | flow | crosses a trust boundary, its catalogue protocol does not encrypt, and encryption is not `yes` | document encryption in transit or a protected tunnel to confirm or dismiss | encryption in transit (TLS); a protected tunnel or VPN |
| `TAMPER-PROTO-CLEARTEXT` | tampering | flow | the same match as `INFO-PROTO-CLEARTEXT` | document integrity protection to confirm or dismiss | encryption in transit with integrity; message signing |
| `EOP-PROTO-ADMIN` | elevation-of-privilege | flow | an administrative protocol (SSH, RDP, WinRM, …) into a more trusted zone | document who may administer and from where to confirm or dismiss | a bastion host; MFA; network allow-lists for administration |
| `SPOOF-PROTO-ADMIN` | spoofing | flow | an administrative protocol whose authentication is `none` or `unknown` | document the administrative authentication to confirm or dismiss | key-based or certificate authentication; MFA |
| `EOP-ADMIN-SERVICE` | elevation-of-privilege | component | a service with administrative or debug purpose and exposure `internet` or `partner` | document why it is exposed and how it is protected to confirm or dismiss | remove the exposure; an administration network; strong authentication |
| `SPOOF-PROTO-BROKER` | spoofing | flow | a message broker protocol (MQTT, AMQP, Kafka, …) whose authentication is `none` or `unknown` | document client authentication to confirm or dismiss | client authentication; per-client credentials or certificates |
| `TAMPER-PROTO-BROKER` | tampering | flow | the same match as `SPOOF-PROTO-BROKER` | document authorization per topic or queue to confirm or dismiss | topic and queue ACLs; message signing |
| `INFO-PROTO-DIRECTORY` | information-disclosure | flow | a directory protocol (LDAP, …) with encryption not `yes` | document channel protection to confirm or dismiss | LDAPS or StartTLS; signing |
| `INFO-PROTO-FILESHARE` | information-disclosure | flow | a file transfer protocol (SMB, FTP, NFS, …) across a trust boundary | document the channel and share permissions to confirm or dismiss | encrypted transfer (SFTP, SMB encryption); least-privilege shares |
| `TAMPER-PROTO-FILESHARE` | tampering | flow | the same match as `INFO-PROTO-FILESHARE` | document signing and write access to confirm or dismiss | SMB signing; checksums; read-only shares |
| `REPUD-PROTO-STATELESS` | repudiation | flow | a stateless protocol (SNMP v1/v2c, syslog UDP, …) with authentication `none` or `unknown` | document how senders are identified to confirm or dismiss | authenticated variants (SNMPv3, TLS syslog); audit logging |
| `TAMPER-PROTO-STATELESS` | tampering | flow | the same match as `REPUD-PROTO-STATELESS` | document integrity protection to confirm or dismiss | message authentication; replay protection |

Version 3 added the twelve protocol rules (`*-PROTO-*`, `EOP-ADMIN-SERVICE`), which read the flow's catalogue protocol and the component's services ([ADR 0067](../adr/0067-protocol-aware-stride-rules.md)); a flow whose protocol is empty or custom matches none of them. Version 2 added `EOP-PUBLIC-PROCESS` and `REPUD-EXTERNAL` ([ADR 0051](../adr/0051-stride-rules-ai-and-mcp.md)); the keys of version 1 are unchanged, and an explanation records the ruleset version of the run that made it. In a STRIDE review the candidates fill matrix cells as `candidate`.

Facts name entities and attribute values, e.g. "Web app (Internet, trust 0) → Customer API (Internal, trust 3)", "authentication: unknown", "asset Customer records: confidentiality high", "dependants: Web app, Admin portal".

## Security test generation (template version 2)

`POST /threat-models/{id}/security-tests/generate` generates drafts for the given threats, or for every open and accepted threat when none is given; candidates, mitigated and dismissed threats are skipped. A template is chosen by the threat's category and the kind of its first target. Every template is control-specific: a threat with linked controls gets one test per control, a threat without controls gets one test. A test's **template key** is `<templateId>|<threatId>|<controlId or ->`; a key that already belongs to a non-obsolete test is skipped and counted. Generation never changes or deletes existing tests. Generated tests are drafts until a user marks them ready.

| Template | Category / target | Type | Steps (action → expected) |
| --- | --- | --- | --- |
| `AUTH-FLOW` | spoofing / flow | authentication | Call *target* from *source* without credentials → request is rejected; call with invalid or expired credentials → request is rejected; call with valid credentials → request is accepted |
| `AUTH-COMPONENT` | spoofing / component | authentication | Access *target* without credentials → access is denied; access with another identity's credentials → access is denied |
| `INTEGRITY-FLOW` | tampering / flow | transport-security | Modify a message from *source* to *target* in transit → *target* rejects it; replay a captured message → *target* rejects it |
| `INTEGRITY-COMPONENT` | tampering / component | negative-authorization | Modify *asset* in *target* without write permission → change is denied; make a permitted change → change is recorded with its author |
| `AUDIT` | repudiation / any | logging-audit | Perform a security-relevant action on *target* → an audit record with actor, time and action exists; as that actor, try to change or delete the record → change is denied |
| `TRANSPORT-FLOW` | information-disclosure / flow | transport-security | Observe traffic from *source* to *target* → payload is encrypted; connect without encryption → connection is refused |
| `ACCESS-COMPONENT` | information-disclosure / component | negative-authorization | As user A, request *asset* belonging to user B from *target* → access is denied; inspect the response → it contains none of user B's data |
| `RATE-LIMIT` | denial-of-service / any | resilience | Send requests to *target* above the documented rate limit → excess requests are throttled; meanwhile send a normal request as another client → it succeeds |
| `PRIVILEGE` | elevation-of-privilege / any | negative-authorization | As a low-privilege user, call an administrative operation of *target* → it is denied; try to change your own role → it is denied |

Template version 2 ([ADR 0068](../adr/0068-protocol-prompts-patterns-and-tests.md)) makes `TRANSPORT-FLOW` and `AUTH-FLOW` steps protocol-specific when the first target is a flow with a catalogue protocol (for example a TLS scan of the port for HTTPS, a plaintext call that must be refused for gRPC, an anonymous connect for MQTT or Kafka, key-only login for SSH); other flows keep the generic steps.

*target*/*source* are component names, *asset* the first linked asset (or "protected data"). When the test is for a control, a final step is added: "Verify control CTL-n *name*" → its acceptance criteria (or "the control is in place"). The title is "*template title*: *threat title*" plus " (CTL-n)" when per control; preconditions name the threat ("Threat THR-n is in scope").

## Security tests and feature test cases

Security tests belong to the threat model. They are not feature test cases: they do not appear on the Test Cases page, in coverage, traceability, the project export, or test result import. Results are recorded by hand. CSV and Gherkin export of the filtered list happen in the browser; each Gherkin scenario is tagged `@sec-<id>` and with its threats' display ids (`@THR-1`), has one `Given` per precondition and a `When`/`Then` per step.

A threat can also be covered by **feature test cases** — the model-based tests that run in CI ([ADR 0016](../adr/0016-threats-covered-by-feature-test-cases.md)):

- **Link.** A feature test case lists the threats it covers (`threatIds`), from the threat model of its own project; any other threat is rejected (`422`). The link is many-to-many and is edited from the test case; a threat reads the ids back as `testCaseIds`. Deleting either side removes the link.
- **Results.** Feature test cases get their results from imports (JUnit, Cucumber). A covering test case whose latest result is failed or error raises the threat's `failing-test` flag, like a failed security test.
- **Summary.** `threatsCoveredByTestCases` counts the open and accepted threats with at least one covering test case.
- **Export.** In the Gherkin export of feature test cases, a scenario is tagged with the display ids of the threats it covers (`@THR-1`), next to its `@tm-<id>` tag.
- **Convert.** `POST …/security-tests/{id}/convert` with a `featureId` of the same project copies a security test into a new manual feature test case: name = title, description = objective, preconditions = the preconditions one per line, steps = the steps, tags `security` and the template id when there is one, `threatIds` = the security test's threats. With a `modelId` of that feature, the test case is assigned to the model's initial state, so it is listed in the model editor and on the Test Cases page; which states and transitions it really exercises is then refined in the editor. Without one it has no assignments. The security test becomes `obsolete` and records `convertedToTestCaseId`; a second convert answers `409`.

## Assurance (residual risk, evidence, acceptance, baselines)

Added by the change `add-tra-assurance`. All new fields are optional on input.

### Residual risk
A threat has a third rating, `residual`, with the same scale, score and thresholds as `inherent` and `current`. It means the expected risk once planned measures are implemented and verified. It is entered by the analyst and **never derived** (ADR 0012). Two more threat flags are computed on read:

| Flag | When |
| --- | --- |
| `residual-above-current` | both set and residual score above current score |
| `unsupported-residual` | both set, residual score below current score, and no linked control is verified |

### Evidence
Evidence is a reference, not a file: `kind` (document, test-report, scan, configuration, review, other), `title`, `link` and/or `note` (at least one), `evidenceDate`, `reviewer`. It belongs to a control or to a security test result (`ownerKind`). A control may be set to `verified` only if it has evidence (`422` otherwise); `verifiedAt` is then set. Deleting the last evidence of a verified control sets it to `implemented`. Controls verified before this change keep their status and read the flag `verified-without-evidence`.

Control flags: `verification-overdue` (verified, `reviewBy` before today UTC) and `verified-without-evidence`.

### Acceptance
Treatment `accept` needs `acceptanceRationale`, `acceptedBy` and `acceptanceExpires` (after today, at most 3 years ahead); `acceptedOn` is set to today. When the expiry date is before today (UTC) the threat reads `effectiveStatus: open` with the flag `acceptance-expired`; the stored record is kept and nothing is changed automatically. Re-accepting with a new expiry clears the flag. Status filters use `effectiveStatus`.

### Baselines
A baseline is an immutable JSON snapshot (`schemaVersion` 1) of the threat model: scope, thresholds, zones, components, assets, flows, threats (with ratings, treatment, acceptance), controls, security tests with latest results, evidence and layout. When a baseline is read, scores, levels and effective status are recomputed from the stored ratings, thresholds and today's date; flags and warnings stay as they were when the baseline was taken. Names are unique per threat model, at most 50 baselines. The comparison matches entities by id and reports threats added, removed or changed (status, effective status, the three levels, treatment), controls whose status changed, and threat counts per current level on both sides.

### Detail fields
- Threat: `threatSource`, `detection`, `existingMitigations`, `confidence` (low, medium, high). `affectedBoundaries` is computed from the threat's targets (the crossing flows it targets, or the crossing flows of a target component).
- Asset: `classification` (public, internal, confidential, restricted), `dataLocation`, `retention`, `encryptionAtRest` (yes, no, unknown; default unknown).
- Flow: `dataClassification`, `authorizationModel`, `entryPoint`.
- Flow warning `CROSSING_SENSITIVE_DATA` ("sensitive data towards less trusted zone"): the flow crosses into a less trusted zone and carries an asset that is confidential or restricted or has personal data.

### Completeness findings
A list on the summary, not a score: components without owner (`COMPONENT_NO_OWNER`) or zone (`COMPONENT_NO_ZONE`), flows with unknown authentication or encryption, threats without inherent rating (`THREAT_NOT_RATED`) or treatment (`THREAT_NO_TREATMENT`), open threats without owner (`THREAT_NO_OWNER`), verified controls without review-by date or evidence, and expiring (30 days) or expired acceptances.

## STRIDE method

A threat model has a `method`: `tra` (default) or `stride` ([ADR 0049](../adr/0049-stride-method-and-matrix.md), FR-127). In a STRIDE review the Risks tab, the risk matrix and the risk counts are hidden, and the findings `THREAT_NOT_RATED`, `THREAT_NO_TREATMENT` and `THREAT_NO_OWNER` are not reported; switching back shows everything again, nothing is deleted. The **STRIDE matrix** (`GET /threat-models/{id}/stride-matrix`) lists every component and data flow against the six categories. Which categories apply follows the STRIDE-per-element table: external entity S, R; process S, T, R, I, D, E; data store T, R, I, D; data flow T, I, D. A cell is `not-applicable` when a person decided so with a reason, otherwise `open` or `mitigated` from the threats of that category that target the element (dismissed ones are ignored), `candidate` when only candidates exist, else `not-considered`. Coverage is the share of applicable cells that are not `not-considered`.

### STRIDE walkthrough and priority

[ADR 0050](../adr/0050-stride-walkthrough-and-priority.md), FR-128, FR-129. The **walkthrough** (`GET /threat-models/{id}/stride-walkthrough`) lists the data flows, boundary crossings first, then by name. A flow shows source, target, protocol, authentication, encryption, assets and the crossing direction, and a step per category that applies to a data flow. A step is *reviewed* when its cell has a threat that is not a candidate, a "not applicable" decision (reason required) or a "considered, no threat" decision (note optional); a flow is reviewed when all its steps are. A cell with only a "considered" decision has the state `considered` in the matrix and counts as considered.

Prompt questions, version 1 (`questionsVersion`; raise it when a question changes):

| Element | Category | Question |
| --- | --- | --- |
| Data flow | Tampering | Can the data be changed on the way, or can the flow be redirected or replayed? |
| Data flow | Information disclosure | Can someone who is not meant to read the data observe it on the way? |
| Data flow | Denial of service | Can the flow be blocked, flooded or slowed so the target no longer gets its data? |
| External entity | Spoofing | Can someone pretend to be this person or system? |
| External entity | Repudiation | Can this person or system deny what it did, without a way to prove it? |
| Data store | Tampering | Can the stored data be changed by someone who is not allowed to? |
| Data store | Repudiation | Can changes to the stored data happen without a record of who made them? |
| Data store | Information disclosure | Can someone read data they are not allowed to see? |
| Data store | Denial of service | Can the store be made unavailable, full or too slow? |
| Process | Spoofing | Can something else pretend to be this process, or can it be tricked into trusting a fake caller? |
| Process | Tampering | Can its code, its configuration or the data it handles be changed? |
| Process | Repudiation | Can an action be taken through it without a record of who did it? |
| Process | Information disclosure | Can it leak data, for example through errors, logs or side channels? |
| Process | Denial of service | Can it be made to stop or to slow down for everyone? |
| Process | Elevation of privilege | Can someone make it do more than they are allowed to? |

**Priority and mitigation.** A threat has an optional `priority` (`high`, `medium`, `low`), set by hand; threats without one sort last. In a STRIDE review a threat needs a category, a title, its targets and a decision: *mitigate* (link controls or write the existing mitigation; status mitigated), *not a threat* (dismissed, with a reason) or *accept* (accepted, with rationale and approver). Which fields and flags apply per method:

| | TRA | STRIDE |
| --- | --- | --- |
| Inherent, current and residual rating, treatment, risk owner | asked, shown | hidden, kept if set |
| Priority | not shown in the editor, filterable | asked, filterable, sortable, groupable |
| Flags `unsupported-reduction`, `unsupported-residual` | raised | not raised |
| Flags `no-control`, `overdue`, `failing-test` | raised | raised |
| Completeness findings for ratings, treatment, owner | reported | not reported |
| Security test generation | unchanged | unchanged |

## Requirements and benchmarks

Catalogues are the tenant's (ADR 0052, FR-131). A threat model maps each item to a status (compliant, non-compliant, open,
recommended, unable-to-test), a note, and threats and controls of that threat model. **An item is covered only when a
linked control is verified**; a status alone never closes a gap. The report lists per catalogue the totals, the covered
items, counts per status and the gaps. A benchmark item can name component types, so a benchmark reads per type. Data
classified restricted counts as high confidentiality for the rules.

The items of the starter sets (ASVS, PCI DSS, ISO/IEC 27001, IEC 62443, OWASP Top 10) carry the STRIDE categories they speak to
(`strideCategories` of a mapping row, ADR 0078, FR-157); the tab shows them in words. It is a reading aid and changes no status.

## Import

An architecture can be imported (FR-135, ADR 0056) from a `.tm7` file, a JSON list or a CSV list. Preview returns a proposal
of zones, components and flows by name with warnings and writes nothing; accepting creates the proposal the person kept in
one transaction and checks it again. Components and zones whose names exist are left out of a preview. Sources are at most 2 MiB and XML with a DOCTYPE
is refused.

A flow in a source may state its protocol, port, version, encryption and authentication (FR-152, ADR 0071): the `.tm7` data-flow properties, CSV columns and JSON fields. Infrastructure code also gives **services** and flow protocols: inbound rules of security groups, network security groups and firewalls open a port on the components that use the group (a service, `internet` when the rule is open to `0.0.0.0/0`, else `internal`) and a rule that names another group gives a flow from that group's components; listeners give a service on the load balancer. A rule opens a port, not a protocol, so the protocol is a guess from the catalogue's default port and the preview says so. Outbound and deny rules are ignored. Nothing is saved before the person accepts.

## Drift

Comparing a source with the model (FR-136, ADR 0057) matches by name and lists `added`, `removed` and `changed` zones, components
and flows. A flow or service whose protocol, port, version or encryption differs is `changed` with the difference (`Web → API: protocol HTTPS → HTTP`; FR-152). The model is not changed; the findings are stored (last comparison only) and shown as unmodelled changes.

## Templates and linked threat models

A template (FR-137, ADR 0058) keeps the zones, components, flows and controls of a model by name, without threats or ratings.
Instantiating adds them to another model in one transaction (controls `planned`; a taken name is a conflict). A component of
type `linked-threat-model` points to another model of the tenant and shows its open threats by level; it is flagged when that
model changed since the component was last saved.

## Management view, gate and security debt

Read-only, computed on read (FR-139, ADR 0060). The gate fails while a threat is open at or above a level by its current rating
(a lapsed acceptance is open again); unrated open threats are reported, not judged. Security debt lists accepted threats by the date
their acceptance lapses. The gate has an optional second check, `blockCleartextCrossings` (off by default, FR-153): it also fails while a flow crosses a trust boundary in cleartext and lists those flows. The report's **Protocols in use** table counts, per protocol, flows, boundary crossings, cleartext crossings and the administrative or debug services that partners or the internet can reach (FR-153).

## Protocols and services

A flow names its **protocol** from a versioned catalogue (about 45 entries such as HTTPS, gRPC, MQTT, PostgreSQL, SSH, SMB), or `custom` with free text, and may state a **port** and a **version** such as `TLS 1.2` (FR-144, ADR 0065). Each entry has a default port, a layer, and whether it encrypts and authenticates by itself. Free text is matched to the catalogue case-insensitively; values written earlier are matched when read and rewritten on the next save. A flow whose protocol contradicts its encrypted-in-transit answer carries a warning (a cleartext protocol marked encrypted, or the other way round); the answer is only ever suggested in the editor, never set.

A component can expose **services**: name, protocol, port, who can reach it (`internal`, `partner`, `internet`, `management`), authentication and purpose (`business`, `admin`, `health`, `debug`) (FR-145, ADR 0066). For a component with services, "reachable from the internet" is derived (a service exposed to the internet); a component without services keeps its flag. A flow may name the service of its target component (`targetServiceId`); it takes the service's protocol and port when it has none. The **attack surface** lists every service, the most exposed first, and flags an admin or debug service that the internet or a partner can reach. Threats still target components; the service is shown on the flow. Nothing here changes a rating.

**Attack paths.** Below the attack surface the tab lists the routes an attacker can take: simple paths of at most 6 hops, at most 200, along the data flows (a bidirectional flow both ways) from an internet-facing component (the flag, or a service exposed to the internet) to a component that holds an asset. Per path: the route, the weakest hop in words (not encrypted, no authentication, either not documented, crossing into a more trusted zone), the open threats on its components and flows (how many have no control) and the highest level among them. The worst come first: most open threats without a control, then the weakest hop, then the shortest route. Computed in the client from the model on every read, never stored; it never changes a rating (issue #157).

## Attack trees

A threat can be a step towards another threat, its goal (FR-140, ADR 0061). The goal says whether its steps combine with `and` or `or`.
The tree view shows each goal with its steps and a roll-up of the likelihood (highest step for `or`, lowest for `and`); the roll-up is
for display only and never changes a rating. A parent must be a threat of the same model and may not be one of its own steps.

## Release versions

A baseline can carry a release label (FR-141, ADR 0062); the newest labelled baseline is the last release. The release summary compares it with
the live model, and the change log lists items created or updated since a time. The log has no author because the model records none.

## Comments

Comments (FR-142, ADR 0063) are attached to a threat, control, component or flow and go with it when it is deleted. A comment can be
assigned ("please review"), resolved and reopened. Only the author edits or deletes it; assigning and resolving are open to every editor.
They are notes: they never change a threat, rating or status.

## Architecture tasks

Architecture tasks (FR-134, ADR 0055) come from a versioned rule set (version 1, ten rules) per component type and flow. A task is
`open`, `done` (the architecture satisfies the rule) or `dismissed` with a reason; a dismissal wins. They are computed on
read. The palette lists the component types with their layer and product names and is searchable.

## Control patterns

A pattern (FR-133, ADR 0054) is a reusable control: key, name, the component types it suits and the STRIDE categories it
addresses. For a component the server lists, per pattern, the *open* threats on it in those categories that are not linked
to the pattern's control yet ("suggested as covered"). Accepting one threat links it to the pattern's control on that component and
creates the control (`planned`) the first time. No rating, status or treatment changes. Built-in patterns: API gateway, web
application firewall, central authentication, encryption at rest, secrets management, audit logging, input validation,
message signing.

## Use cases

A use case (FR-132, ADR 0053) is an actor's sequence of steps. A step may name a component and a data flow of the threat
model. The misuse view reads, per step, the threats that target its component or flow, the distinct flows used, and the
steps that name an element but have no threat. Derive returns drafts from the scenario descriptions of the project's
features and saves nothing.

## Issue tracker tickets

A project can be connected to Jira (Cloud or Data Center) or Azure DevOps ([ADR 0048](../adr/0048-issue-tracker-tickets.md), API in [05-api.md](05-api.md#issue-tracker), FR-126). A threat or a control then has a **Create ticket** action; the ticket (key, link, status) is shown on it, and reading the tracker again keeps the status in step. A ticket is never required, never part of a baseline or an export, and never changes a rating or a threat. When the ticket of a **planned** control is done, the control becomes **implemented**; verifying it still needs evidence. Creating a ticket is a decision of a person: no AI proposal creates one.

## AI assistance

Added by the change `add-threat-model-ai-agent`; see [07-ai-integration.md](07-ai-integration.md#threat-model-assistant).

- `aiEnabled` on the threat model (default false).
- `origin` `ai` (and `source`, the model id) on threats, security tests, controls, zones, components, assets and flows created from an accepted proposal. AI-created threats start `open`: accepting the proposal is the confirmation, so they skip the candidate step of rule suggestions.
- AI-created security tests start as `draft`.
- Proposals are stored in `tm_proposals` and never counted in summaries, matrices or exports.
