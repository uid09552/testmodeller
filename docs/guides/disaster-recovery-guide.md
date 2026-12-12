---
title: Disaster recovery guide
type: guide
status: active
tags: [disaster-recovery, guide, user-guide]
related: [../specification/10-disaster-recovery.md, ../disaster-recovery/README.md, ../adr/0033-project-is-the-it-service.md]
---

# Disaster recovery guide

How to plan the recovery of an IT service in TestModeller, and how to run a recovery. The rules are in
[10 Disaster recovery](../specification/10-disaster-recovery.md); the standards behind the stages
(NIST SP 800-34, BSI 200-4) are in the [knowledge base](../disaster-recovery/standards-reference.md).

## The idea

**A project is an IT service.** The project you already use for models and the threat model can also carry its
disaster recovery plan. A new project has none: you **create** it, like the threat model (right-click the project,
*New disaster recovery plan*, or the button on the project's Explorer page). Nothing is entered twice, and the plan belongs
to your tenant like everything else in the project. *Delete disaster recovery plan* in the menu of the plan's row removes
the plan with everything in it (after a confirmation); the project stays.

Right-click a row of any list (or press the Menu key on it) to edit or delete it, or to declare a recovery from a
runbook; double-click or Enter opens it.

## Plan an IT service

1. **Create or pick a project** in the tree. Its name and description are the IT service's.
2. **Create the plan** (*New disaster recovery plan*), which opens it; later, open the **Disaster recovery** row below the project in the tree. The guide opens, with a stepper
   of five phases (Understand, Design, Define recovery, Assign responsibilities, Validate) and, below it, quick links:
   a card per phase with a link to every page of the plan, each with a status circle (green done, yellow started). The quick links can be collapsed;
   *Plan* and the *Next* step are in the header. The tour in one line shows
   the eight stages with their state: a number for *open*, dots for *started*, a check for *done*. Each stage has questions to answer and the forms to do it. The guide opens on the first stage that
   is not done, every stage has its own address, and *Back* and *Next* move through them.

| Stage | What you do |
| --- | --- |
| 1 IT service | Name the owner; set criticality and the objectives: MTPD (longest tolerable outage), RTO (restore time) and RPO (data loss). RTO may not exceed MTPD |
| 2 Business impact | Rate what an outage costs each business process, per kind of damage, at 1 h, 4 h, 24 h, 3 days and 1 week. The **BIA matrix** page shows the result and suggests the MTPD |
| 3 Elements and dependencies | List the parts of the service and what each depends on. The **Diagram** page draws it: drag nodes, drag the handle under an element onto another node to connect, and see the restore order, single points of failure and RTO conflicts |
| 4 Disruptions | What can take the service down; likelihood and impact 1 to 4; decide for each: *DR required*, *high availability*, *accepted* or *degraded*. The catalog on the **Analysis** page suggests common ones |
| 5 Strategies | How each disruption is met and what recovery time and data loss that really achieves; the **Analysis** page checks it against your objectives |
| 6 Runbooks | The steps in the phases activation, recovery and reconstitution, each with an owner role and an expected result. Reference secrets, never write them in |
| 7 People and communication | Roles with deputies and escalation levels; who is told what, how and how often |
| 8 Test and plan | Exercises with measured recovery time, follow-up actions, then **Plan → Approve plan** |

3. **Use the AI assistant** in any stage ("AI suggestions"). It proposes items that follow NIST and BSI and fit
   what you have already. In the first stage it proposes objectives derived from your business impacts. You see
   proposals as cards: **nothing is saved until you accept one**, and it never decides for you (decisions,
   approvals, people and owners stay yours). It needs an AI provider in Settings.

## Check readiness and standards

- The guide header shows a readiness score from 0 to 100 and what is missing. The **Explorer** page (*Explore
  projects*, top of the tree) shows the score of every project of your tenant as `DR 72 %`.
- **Analysis** shows the dependency analysis, the strategy check and how far the plan meets 21 requirements of
  NIST SP 800-34, BSI 200-4 and ISO 22301. It is a planning aid, not a certification.

## Approve and keep the plan

- **Plan** generates the handbook as Markdown (download it so it stays readable when the tool is down).
  *Approve plan* freezes it as a numbered version. It needs the objectives and at least one approved runbook.
- Tests expire: a passed test counts for a year in the score. Follow-ups that are overdue lower it.

## Run a recovery

1. On **Runbooks**, choose *Declare a recovery* for a runbook with steps. The run works on a **copy** of the steps,
   so editing the runbook afterwards never changes a recovery under way.
2. On **Recovery runs**, move each step: *Start*, *Done*, *Failed* or *Skip*. *Failed* and *Skip* ask for a reason.
   Every move records who and when. Two people cannot overwrite each other: a stale view gets a message and reloads.
3. *Close recovery* records lessons learned. The outcome is *completed* when every step is done or skipped,
   otherwise *aborted*.

## Attach evidence

An auditor wants proof, not a note. Attach a screenshot, log or report to a recovery run (or to one step: the paperclip on
the step), to a DR test or to an action item (right-click, *Evidence*). Accepted: png, jpg, gif, webp, pdf, txt, log, md, csv
and json up to 5 MiB; 25 files per item, 500 files and 200 MiB per plan. Never add passwords or keys. Files are downloaded,
never shown in the browser, and are **not virus-scanned**: open downloads as you would any file from a colleague. On
**Plan**, *Download evidence package* gives one zip with every file and a list with checksums. Uploads, downloads, deletes and
exports are in the audit trail, without file names.

## Roles and limits

- The `User` role can read everything; changing, declaring and asking the assistant need `Editor`.
- Adding and deleting evidence needs `Editor`; reading and downloading need `User`.
- Each kind holds at most 500 items per IT service (100 runbooks, 200 recovery runs, 50 plan versions).
- The audit trail records who did what and when, never the content of the plan.

## Terms

The area says *disruption* where dra-plan said scenario, and *element* where it said component. See the
[glossary](../specification/01-glossary.md).
