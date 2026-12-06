---
title: Templates and linked threat models
type: adr
status: accepted
date: 2026-12-06
tags: [threat-model, templates, chaining]
related: [0056-architecture-import.md, 0005-jwt-auth-and-tenancy.md, ../specification/09-threat-modeling.md]
---

# ADR 0058: Templates and linked threat models

## Context

Issue #107. Teams model the same kind of system again and again, and large systems are several threat models that
depend on each other.

## Decision

- **Template** = zones, components, flows and controls of a threat model, stored as JSON per tenant (`tm_templates`, unique
  name). Threats, ratings, assets and links to other models are not copied: a template is a starting architecture, never a
  statement about risk (ratings never change automatically).
- `POST /threat-model-templates` reads the threat model named in the body (checked with `require_tenant`), `GET`/`DELETE`
  list, read and remove, all filtered by the caller's tenant in storage. `POST /threat-models/{id}/templates/{templateId}/instantiate`
  creates everything by name in one transaction, controls as `planned`; a taken name is `409` and nothing is created.
- **Chaining**: a component of the new type `linked-threat-model` carries `linkedThreatModelId`, another threat model of
  the same tenant (not itself). The handler checks the id from the body with `require_tenant`; storage checks it again.
- `GET /threat-models/{id}/linked-summaries` returns, per link, the open threats by level of the linked model and
  `changedSinceLinked` (anything in the linked model changed after the component was last saved). Saving the component
  acknowledges the change. The linked model's data are read only after its tenant is checked again.
- The tenant guard does not resolve `/threat-model-templates/{id}` (a template is not a path entity); storage always
  filters by tenant.

## Out of scope

Release versions of the linked model (#110) and cross-model rating roll-ups.
