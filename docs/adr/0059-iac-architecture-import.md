---
title: Infrastructure-as-code sources for the architecture import
type: adr
status: accepted
date: 2026-12-06
tags: [threat-model, import, iac]
related: [0056-architecture-import.md, ../specification/09-threat-modeling.md]
---

# ADR 0059: Infrastructure-as-code sources for the architecture import

## Context

Issue #105, stage 2: Terraform, CloudFormation and Bicep resources should become a proposal.

## Decision

- The import source `format` gains `terraform`, `cloudformation` (JSON or YAML) and `bicep`; preview, accept and drift use the
  same call, so nothing is persisted before the person accepts (rule 8).
- The parsers are a conservative text scan (`arch_iac.rs`), not evaluators: resource declarations and the names of other resources
  inside a block. No module, variable, file or URL is followed, so a source cannot make the server read anything. The 2 MiB
  limit and the item limits of ADR 0056 apply.
- Resource types map to component types by name tokens (`aws_db_instance` → relational database, load balancers and API
  gateways → API gateway and internet facing, …); virtual networks become zones (trust 2, kind internal, to be reviewed); resources
  that are not architecture (security groups, policies, listeners, …) are skipped and counted in one warning.
- A reference between components is a `depends-on` flow, flagged in a warning as a dependency, not a data flow.
- **Cloud inventory (stage 3)** stays out of scope: it needs stored credentials and a security review first.
