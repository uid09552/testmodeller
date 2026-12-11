---
title: Threat modeling guide
type: guide
status: active
tags: [threat-modeling, security, risk, stride, guide]
related: [../specification/09-threat-modeling.md, ../specification/06-ui.md, ../adr/0011-threat-model-entities-and-security-tests.md, ../adr/0012-residual-risk-and-baselines.md]
---

# Threat modeling guide

This guide walks through building a threat model in the UI, from the first
component to a report you can hand to a reviewer. It describes how to use the
feature; the rules behind it (how crossings, scores, flags and suggestions are
computed) are in [09 Threat modeling](../specification/09-threat-modeling.md),
and every screen in detail in [06 UI](../specification/06-ui.md#threat-modeling-fr-060-to-fr-076).

The examples use the *Webshop* project shown in the screenshots: a browser, an
API gateway, a shop API, an identity provider and a customer database.

## The idea in one minute

A project has at most one **threat model**. It answers five questions, and
each has a place in the workspace:

| Question | Where |
| --- | --- |
| What are we building? | Diagram, Components, Data Flows, Zones, Assets |
| What can go wrong? | Threats |
| How serious is it? | Risks |
| What do we do about it? | Controls |
| Did it work? | Security Tests, Baselines, Report |

A **threat** is a potential attack scenario. Its **risk** is how likely and how
damaging that scenario is. A **control** is a measure that prevents, detects or
corrects it. They are separate records on purpose: linking a control never
changes a rating by itself, because only you can judge whether it works.

**Quick edits.** Right-click a row in any table (or press the Menu key on it) for the changes that need no editor:
confirm or dismiss a threat, set its priority or treatment, change a control's or test's status, mark a flow encrypted,
duplicate a component, copy an ID, or delete (always confirmed).

## 1. Create the threat model

Right-click a project in the tree and choose **New Threat Model**. It appears
directly under the project with a shield icon; click it to open the workspace.
Everything below is a tab of that workspace, and the tab is part of the URL, so
a link opens exactly what you were looking at.

On the **Description** tab, fill in the scope, objectives, assumptions and
exclusions (the fields grow with your text). They are the first thing a reviewer reads, and they appear at the
top of the report.

The **Overview** tab then shows the counts and the findings.

![The Overview tab: counts, threats by status and level, the risk matrix and what is missing](../screenshots/09-threat-overview.png)

## 2. Describe the architecture

Start with the **zones**: regions of different trust, from 0 (untrusted, the
internet) to 4 (most trusted, for example the customer data). Then add the
**components** (services, databases, identity providers, external users…),
the **assets** they handle, and the **data flows** between them.

You can work in the tables or on the **Diagram**. Pick a type, press *Add
component*, drag from a connector dot to another component to draw a flow, and
drag a component into a zone to place it there. Both ways make the same saves.

![The data-flow diagram, with zones as dashed regions and diamonds where a flow crosses a trust boundary](../screenshots/10-threat-diagram.png)

The diamond on a flow marks a **trust-boundary crossing**: the two ends are in
zones with different trust levels. Crossings are where most threats live, so
the workspace asks the questions you would ask: is the flow authenticated, is it
encrypted, does it carry sensitive data towards a less trusted zone? Anything
you have not answered reads *Not documented* rather than defaulting to "fine",
and shows up as a warning.

![The Components tab, with owner, zone, exposure and the missing-information warnings](../screenshots/11-threat-components.png)

Tips:

- Give every component an **owner** and a **zone**. A component without either is the first thing the completeness findings list.
- Mark **internet-facing** components. Several suggestion rules start from that flag.
- Link an architecture component to the **Feature** that implements it. The mapping is what lets a threat lead you to the model-based tests of that feature.
- Positions, shapes and colours on the diagram are saved with the threat model and change nothing about the analysis.

## 3. Find threats

Open **Threats**. You have two ways to get threats in:

- **Add threat** records one yourself, classified by STRIDE (spoofing, tampering, repudiation, information disclosure, denial of service, elevation of privilege), with the components or flows it targets.
- **Suggest threats** applies a fixed set of STRIDE rules to your architecture. Each match becomes a **candidate**, with the rule, the facts that matched, what information is missing, and the controls it recommends.

A candidate is not a finding. Its explanation lists what would **confirm or
dismiss** it — typically "document the authentication method" — because a
control not being documented is a question to check, not proof that it is
missing. Confirm the ones that apply, or dismiss them with a reason. A rule
suggests a threat for a given target once; dismissing it does not bring it back.

The table works like a spreadsheet and stays fast with thousands of threats: it loads rows as you scroll.
Search by ID, title or scenario; filter by status, category, origin, current risk level, target or flag (pick
several values in one filter); click a column header to sort (shift-click to add a second column); and use
**Group by** to put the threats under collapsible headers with counts, for example per risk level. Tick rows
to **Confirm** or **Dismiss** several at once. The table remembers your filters, grouping, sort and column widths.

![The Threats tab: manual threats with ratings and flags, followed by rule-suggested candidates](../screenshots/12-threat-threats.png)

A threat moves through `candidate → open → mitigated | accepted | dismissed`.
Flags tell you what needs attention: *No control*, *Controls planned only*,
*Failing test*, *Overdue*, and, once ratings are set, *Residual risk lower than
current without a verified control*.

## 4. Rate the risk

Each threat can carry up to three ratings, each a likelihood (1–5) times an
impact (1–5):

| Rating | Meaning |
| --- | --- |
| Inherent | Before any control |
| Current | With the controls that exist today |
| Residual | Expected once planned measures are in place and verified |

A missing rating is *Not assessed*, never a silent default. The **Risks** tab
shows the 5 × 5 matrix (switch between current, inherent and residual) and a
register with treatment, owner and due date. "Change levels" edits the
thresholds that map scores to Low, Moderate, High and Critical.

![The Risks tab: the matrix and the register with inherent, current and residual levels](../screenshots/13-threat-risks.png)

Choose a **treatment** for every threat: mitigate, avoid, transfer or accept.
Accepting a risk is a decision with an owner, so it asks for a rationale, who
accepts it, and an **expiry date**. When that date passes, the threat reads as
open again and is flagged, but the earlier record is kept; re-accepting with a
new date clears it.

## 5. Plan and verify controls

**Controls** are preventive, detective, corrective or compensating, and move
from *planned* through *implemented* to *verified*. *Verified* needs
**evidence**: a reference to a document, test report, scan, configuration or
review (a link and/or a note, who reviewed it, and when). Evidence is a
reference, not an uploaded file. A review-by date flags a verification that has
gone stale.

![The Controls tab: type, status, evidence count, and linked threats and security tests](../screenshots/14-threat-controls.png)

### STRIDE instead of risk ratings

If you do not want likelihood and impact, choose the method **STRIDE per element** when you create the threat model or on
the **Description** tab. The **STRIDE matrix** tab then lists every component and data flow against the categories that
can happen to its kind. Open a cell to see its threats, add one, or mark the cell *not applicable* with a reason. The header
counts how many applicable cells you have considered. Ratings and risk views are hidden, not deleted: switching back to TRA
shows them again.

#### Walk through the data flows

The **Walkthrough** view of the STRIDE page (switch *Matrix* / *Walkthrough* at its top) lists your data flows, the ones that cross a trust boundary first. For each flow it shows
what you know (protocol, authentication, encryption, assets) and asks one question per category: for example "Can the data
be changed on the way?" For each, add a threat, choose **Considered, no threat**, or mark it **Not applicable** with a
reason. Your answers show in the STRIDE matrix. Instead of a rating, give a threat a **Priority** (high, medium or low) in its
editor; the threat table sorts, filters and groups by it.

### Tickets in Jira or Azure DevOps

Mitigations are usually worked in a ticket system. **Issue tracker** in the page header connects the project to
**Jira Cloud** (account e-mail and API token), **Jira Data Center** (personal access token) or **Azure DevOps** (a
personal access token, scope *Work Items: Read & write*). The token is stored sealed and never shown again; leave the field
empty later to keep it. **Test connection** checks the address, the token and the project.

Then a threat or a control has **Create ticket** in its editor. The ticket's key links to the tracker and its status shows
as text and an icon. Statuses are read again every ten minutes, when you press **Read status now**, and at once if you add
the shown webhook address in Jira or in an Azure DevOps service hook (*Work item updated*). When the ticket of a
*planned* control is done, the control becomes *implemented*. It never becomes *verified* by itself: that still needs
evidence. A ticket never changes a threat or a rating. The tracker must be reachable on a public `https` address; an
on-premises server on a private address needs `TM_WEBHOOK_ALLOW_PRIVATE=true`.

From a candidate's editor, **Add as control** creates a planned control linked
to that threat from the rule's recommendations.

### Import an architecture

**Import** in the page header reads a Microsoft Threat Modeling Tool file (`.tm7`), a JSON list or a CSV list. Press **Preview**
to see the zones, components and flows that would be created and the warnings (for example that zones need a trust
level); leave out what you do not want and then **Create from proposal**. Nothing is saved before that. In CSV, one row is
one element: `kind` is `zone`, `component` or `flow`, with the columns `name`, `type`, `zone`, `source`, `target`, `label`,
`protocol`, `port`, `protocolVersion`, `encrypted`, `authentication`, `internetFacing` and `trust`. A `.tm7` file also gives the protocol, port, authentication and encryption of each data flow where the template filled them in.

Infrastructure code works the same way: choose **Terraform**, **CloudFormation** or **Bicep**, add the file and press **Preview**.
Networks become zones, resources become components and references become dependency flows. Check them: a reference is a
dependency, not necessarily a data flow, and trust levels are yours to set. Security group, network security group and firewall rules and load balancer listeners give each component its **services** and the flows between groups a protocol and port. A rule opens a port, not a protocol, so the protocol is **guessed** from the port (443 → HTTPS); the preview warns, so check each one before you create the proposal.

### Find drift

When the real system changes, open **Import**, give the new source and press **Compare with the model**. You see what was
added, removed or changed since the model was made. A flow that now uses another protocol, port or encryption (`Web → API: protocol HTTPS → HTTP`) is listed as changed. Nothing changes in the model; the list stays under **Architecture
tasks → Unmodelled changes** until the next comparison. To take over what was added, use **Preview** and **Create from proposal**.

### Templates and linked models

**Templates** (page header) saves the zones, components, flows and controls of this model under a name, for you and your
tenant. *Use in this model* adds them to another model (controls start as planned; threats and ratings are never copied).
For a large system, add a component of type **Linked threat model** and choose the other model: the dialog shows its open
threats and says when it changed since you last saved the component.

### Management view and pipeline gate

The **Management** tab (Report phase) shows open threats by level, the highest risks, how the open threats changed between your
baselines, and the **security debt**: threats you accepted until a date, which are open again after it. A pipeline can ask
`GET /threat-models/{id}/gate?level=high` and stop when `pass` is false; the answer lists the blocking threats. Add `&blockCleartextCrossings=true` to also stop while a data flow crosses a trust boundary in cleartext; the answer then lists those flows. The check is off by default. The report's **Protocols in use** table shows, per protocol, the flows, boundary crossings, cleartext crossings and the admin or debug services that partners or the internet can reach.

### Protocols and services

On a data flow pick the **Protocol** (HTTPS, gRPC, MQTT, SSH, …) from the list, or type your own. Picking one offers its default **port**. If
the protocol and **Encrypted in transit** disagree, the flow shows a warning; if the answer is not documented, the editor suggests one and
you decide. On a component, add the **Services** it exposes: protocol, port, who can reach it, how it authenticates and what it is for. A
flow can name the **service** it uses. The **Attack surface** tab lists every service, the most exposed first, and flags an admin or debug
service that the internet or a partner can reach. Below it, **Attack paths** lists the routes from an internet-facing component across your
data flows to a component that holds an asset, worst first, with the weakest hop in words (not encrypted, no authentication) and the open threats
on the way. It needs internet-facing components, assets on components and the flows between them. Nothing here changes a rating.

### Attack trees

To think like an attacker, open a threat and choose its **Goal**: the threat it is a way to reach. On the goal choose whether
**all steps** or **any one step** are needed. The **Attack trees** tab shows each goal with its steps and what their likelihood
implies. This is a reading aid: it never changes a rating.

### Releases

Give a baseline a **Release label** (for example `2.3.0`) when you create it at a release. The **Management** tab then shows what
changed **since the last release**: threats and controls added, removed or changed, and the items created or updated since. The
model does not record who made a change.

### Comments and describing your service

Open a threat, control, component or flow and use **Comments** to ask a question or ask someone to look at it. Name the person in
*Assign to*; **Resolve** the comment when it is dealt with. Only you can edit or delete your own comment. If someone else saved
the same item first, you are told to reload instead of overwriting their change.

If the assistant is enabled, **Describe your service** (Components) takes a few sentences and proposes zones, components and flows.
Nothing is saved until you accept the proposal.

### Architecture tasks

**Architecture tasks** lists what a component of its type usually still needs: a backup for a database, an identity
provider for an internet-facing app. A task closes by itself when you draw or set what it asks for. If it does not apply,
**Dismiss** it with a reason; **Reopen** takes that back. The **Palette** searches component types by name, layer or
product (try *S3*) and adds one to the model.

### Control patterns

Under **Control patterns** the tool shows where a well-known control, such as an API gateway or encryption at rest, would
cover open threats on a component. These are only *suggested as covered*. Press **Link control** for each threat you agree
with: the first time this creates a planned control on the component, then the threat is linked to it. Your ratings and the
threat's status do not change; verify the control with evidence like any other. The diagram shows *Pattern N* under
components that have such a control.

**Controls and tests for protocols.** When a flow of a component uses a catalogue protocol such as HTTPS, gRPC, SSH, MQTT,
LDAP, SNMP or SMB, protocol patterns (modern TLS, mutual TLS, key-only SSH, broker authentication, LDAPS, SNMPv3, SMB
signing) are suggested for the component and cover open threats on that component and on those flows. Generated security
tests for such flows name the protocol and port, for example a TLS scan or a plaintext call that must be refused.

### Use cases

Under **Use cases** write down how an actor uses the system: a name, the actor and the steps. For a step name the
component or the data flow it uses. Once saved, each step shows the threats that already sit on that element, or *No
threat yet* with an **Add threat** button. *Draft from features* turns the scenario descriptions of your features into
drafts; nothing is saved until you review a draft and save it.

### Requirements and benchmarks

Add a standard (OWASP ASVS, OWASP Top 10, PCI DSS, ISO/IEC 27001 Annex A or IEC 62443 starter set) or import your own list, such as a CIS benchmark, as CSV with the
columns `ref,text,level,componentTypes` under **Requirements → Manage catalogues**. For each item set a status, link the
controls and threats that answer it, and add a note. An item counts as covered only when a linked control is **verified**,
so the *Gaps only* filter shows what still needs a control with evidence. The starter sets are short summaries; check the
official publication before you claim compliance.

## 6. Test it

**Security Tests** are a list of their own: they belong to the threat model and
do not appear on the Test Cases page, in coverage or in traceability. Write
them by hand, or use **Generate tests from threats** to draft them from
templates, one per linked control. Generated tests start as drafts; mark them
ready, run them, and **Record result** (passed, failed or not run). A failed
latest result flags the threat. If a threat is dismissed or a control is
unlinked, the tests generated for it are marked stale; they are never changed
or deleted for you.

![The Security Tests tab, with generated tests, their threats and controls and the latest result](../screenshots/15-threat-security-tests.png)

CSV and Gherkin export cover exactly the tests the table shows.

## 7. Take a baseline and report

A **baseline** is an immutable snapshot of the whole threat model at a point in
time: scope, architecture, ratings, treatments, controls, evidence and tests.
Take one before a release or a review. *Open* shows it as a read-only report,
and *Compare* lists what changed since: threats added, removed or changed,
controls whose status moved, and the number of threats per level on both sides.

![The Baselines tab](../screenshots/16-threat-baselines.png)

The **Report** tab renders the live model, or any baseline, as a threat and
risk assessment. *Export Markdown* gives you the text.

![The Report tab](../screenshots/17-threat-report.png)

## Using the AI assistant

**Threats from protocols.** The assistant sees each flow's protocol, port, version and known weaknesses and the services of
every component. In the flows table and in the services list, *Propose threats for this protocol* asks for threats of that
protocol only. You see proposals as cards and nothing is saved until you accept one. The STRIDE candidates of the rules
(ruleset version 3) also use the protocols: cleartext across a boundary, administration, brokers, directories, file
transfer and exposed administrative services.

Each threat model has an **AI** launcher in the bottom-right corner of the
workspace. It is **off by default**: turning it on shows which provider and
which endpoint host will receive your data, and *Preview context* shows exactly
what would be sent before anything is.

Ask it what could go wrong with part of the architecture, to sketch zones,
components and flows from a description, to propose ratings or controls for a
threat, to draft security tests, or to review the model. Each answer arrives as
a **card** with its content, a rationale and the model that produced it. A
review is advisory text and has nothing to accept.

![The threat model's AI assistant over the Threats tab](../screenshots/18-threat-ai-assistant.png)

Things to know:

- **Nothing is saved until you accept it.** Accepting writes through the API and then updates the workspace; rejecting leaves no trace. Proposals are never counted in summaries, matrices or exports.
- Ratings from a proposal are applied **only on accept**, and the card shows the old and the proposed value.
- Accepted entities carry an **AI** badge and the model id as their source. AI-created threats start as open (accepting is your confirmation); AI-created tests start as drafts.
- The assistant cannot delete anything, accept or dismiss a threat, set a treatment or an acceptance, add evidence, change thresholds or mark a control verified. An answer that tries is rejected as invalid. Text from your model is sent as delimited data, and the assistant has no tools to call.
- The provider is configured in the environment; see [AI integration](../specification/07-ai-integration.md).

## Working with the rest of TestModeller

- A component mapped to a **Feature** links the threat model to the model-based tests of that feature.
- The project tree, search and tenant rules are the same as everywhere else; a threat model is deleted with its project.
- The threat-model screens are part of the documented UI, so they are regenerated with the other [screenshots](../screenshots/README.md).
