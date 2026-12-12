---
title: NIST SP 800-34 and BSI 200-4 reference for the guide
type: domain
status: active
tags: [nist, bsi, standards, guide, compliance]
description: What the two standards ask for, in implementer's terms, and where TestModeller answers each requirement (guide stage, data kind, computed check).
related: [README.md, guide-implementation.md, domain/standards-mapping.md, ../specification/10-disaster-recovery.md]
---

# NIST SP 800-34 and BSI 200-4 reference

A summary for design, not the standards. Check the official publications before claiming compliance:
NIST SP 800-34 Rev. 1 *Contingency Planning Guide for Federal Information Systems*; BSI-Standard 200-4
*Business Continuity Management* with IT-Grundschutz modules **DER.4** (Notfallmanagement) and **CON.3**
(Datensicherungskonzept). Supplementary: NIST SP 800-184 (cyber event recovery), NIST CSF 2.0 Recover,
ISO 22301, ISO/IEC 27031.

## Vocabulary both standards share

| TestModeller | NIST | BSI | Meaning |
| --- | --- | --- | --- |
| MTPD | MTD | MTA (maximal tolerierbare Ausfallzeit) | Longest outage the business survives |
| RTO | RTO | WAZ (Wiederanlaufzeit) | Time allowed to restore; **RTO ≤ MTPD** |
| RPO | RPO | MTDV (maximal tolerierbarer Datenverlust) | Data loss allowed, as time |
| Business impact | BIA | BIA (Vorfilterung, Schadensszenarien, Prozessbewertung) | Impact over time per process |
| Disruption | threat, scenario | Szenario | Event that takes the service down |
| Strategy | contingency strategy | Kontinuitätsstrategie | How a disruption is met |
| Runbook | recovery procedure | Wiederanlauf-/Wiederherstellungsplan | The steps |
| Roles | roles and responsibilities | BAO (Besondere Aufbauorganisation) | Emergency organisation |
| Plan version | approved plan | Notfallhandbuch | The frozen, approved handbook |

NIST plan phases: **Activation and notification → Recovery → Reconstitution** (the `phase` of a runbook
step). BSI states map as: Alarmierung → activation; Notbetrieb and Wiederanlauf → recovery;
Wiederherstellung → reconstitution.

## NIST SP 800-34, the seven steps

| # | NIST step | Guide stage | Data (kind) | Computed check |
| --- | --- | --- | --- | --- |
| 1 | Contingency planning policy | out of scope (organisation level) | – | – |
| 2 | Business impact analysis: processes, MTD/RTO/RPO, resources, priorities | 1 IT service, 2 Business impact | profile objectives, `business-impacts` | compliance *Step 2* |
| 3 | Preventive controls | 3 Elements and dependencies | `elements`, `dependencies` | dependency analysis; compliance *Step 3* |
| 4 | Contingency strategies (backup and recovery, alternate site, replacement) | 5 Strategies | `strategies` | strategy check (gap); compliance *Step 4* |
| 5 | Develop the contingency plan | 6 Runbooks, 7 People and communication, 8 Plan | `runbooks`, `roles`, `communication-rules`, plan versions | approval gate; compliance *Step 5* |
| 6 | Testing, training and exercises | 8 Test and plan | `tests`, `action-items` | readiness (tested within 365 days); compliance *Step 6* |
| 7 | Plan maintenance | 8 Test and plan | plan versions, action items | overdue follow-ups; compliance *Step 7* |

NIST impact level (FIPS 199 availability low, moderate, high) corresponds to the service **criticality**
(tier 1 to 4) here.

## BSI-Standard 200-4 elements

| BSI element | Guide stage | Data | Computed check |
| --- | --- | --- | --- |
| BAO: crisis organisation, roles, deputies | 7 | `roles` (every role has a deputy) | compliance *BAO* |
| MTA, WAZ, MTDV | 1 | MTPD, RTO, RPO | compliance *MTA, WAZ, MTDV* |
| BIA: process assessment over time | 2 | `business-impacts` (at least two ratings) | compliance *BIA*; BIA matrix |
| Notbetriebsniveau (minimum operating level) | 4, 5 | disruption decision *degraded*, strategy *degraded mode* | not computed |
| Ressourcen, Abhängigkeiten | 3 | `dependencies` | dependency analysis |
| Risikoanalyse | 4 | `disruptions` (likelihood × impact, decision) | readiness |
| Soll-Ist-Vergleich | 5 | strategy estimates against objectives | strategy check; compliance *Soll-Ist-Vergleich* |
| Kontinuitätsstrategien | 5 | `strategies` | compliance *Step 4* |
| Alarmierung, Eskalation | 7 | `roles` (escalation level), `communication-rules` | compliance *Alarmierung, Eskalation* |
| Notfallhandbuch | 8 | plan versions | compliance *Notfallhandbuch* |
| Tests und Übungen | 8 | `tests` with measured RTO | compliance *Tests und Übungen* |
| Kontinuierliche Verbesserung | 8 | `action-items` | compliance *Kontinuierliche Verbesserung* |

**IT-Grundschutz DER.4** (emergency management) is the module behind the BAO, alerting and handbook
rows. **CON.3** (backup concept) is what a *backup and restore* strategy must satisfy: defined backup
intervals that meet the RPO, restore tests that meet the RTO, offsite or immutable copies. The strategy
type `backup_restore` is only credible once a DR test with a measured RTO exists.

## ISO 22301 clauses

Summarised from the business continuity management system standard (clauses 8 and 9, 10.2); check the official text.

| Clause | Guide stage | Data | Computed check |
| --- | --- | --- | --- |
| 8.2.2 Business impact analysis | 1, 2 | `business-impacts`, objectives | compliance *8.2.2* |
| 8.2.3 Risk assessment | 4 | `disruptions` (every one decided) | compliance *8.2.3* |
| 8.3 Continuity strategies and solutions | 5 | `strategies` | strategy check; compliance *8.3* |
| 8.4 Continuity plans and procedures | 6, 7 | approved `runbooks`, `roles` | compliance *8.4* |
| 8.5 Exercise programme | 8 | `tests` completed within 365 days | compliance *8.5* |
| 9.1 Monitoring and measurement | 8 | `tests` with measured RTO | compliance *9.1* |
| 10.2 Continual improvement | 8 | `action-items`, none overdue | compliance *10.2* |

## What good looks like, per stage

1. **IT service**: owner named; MTPD, RTO, RPO set; RTO ≤ MTPD; criticality chosen. MTPD comes from the BIA: the shortest outage at which a process is rated high (3) or severe (4); RTO is clearly below it; criticality is tier 1 when a severe rating occurs within 4 hours.
2. **Business impact**: every business process rated at several durations (1 h, 4 h, 24 h, 3 d, 1 w);
   customer impact, data criticality and regulation noted; the first duration with a high rating gives the
   tolerable outage and so a suggested MTPD.
3. **Elements and dependencies**: parts have their own RTO/RPO within the service's; every dependency has a
   criticality; outside critical dependencies say whether they have a recovery plan of their own; no circles.
4. **Disruptions**: from the catalog and local knowledge; likelihood and impact 1 to 4; every one decided
   (*DR required*, *high availability*, *accepted*, *degraded*). Never leave *undecided* at approval.
5. **Strategies**: each *DR required* disruption is covered; the estimate meets the objective or the gap is
   named and owned.
6. **Runbooks**: steps per phase, with an owner role and an expected result; approved ones only count.
   **Reference secrets, never write them into a step.**
7. **People and communication**: roles with deputies and escalation levels; rules say who is told, by which
   channel, how often. Contacts are references to a directory, never credentials.
8. **Test and plan**: an exercise with measured RTO and RPO within the last year per *DR required*
   disruption; findings become action items; the plan is approved as a version.

## Rules that follow from the standards

- RTO ≤ MTPD, and an element's RTO and RPO stay within the service's (enforced, 422).
- A plan is approved only with objectives and an approved runbook (enforced, 409).
- Evidence of testing expires: a passed test counts for 365 days in the readiness score.
- A recovery runs on a **snapshot** of the runbook; changing the runbook later never changes a running recovery.
- AI output, if added, is advisory and never approves or declares anything (AGENTS.md rule 8).
