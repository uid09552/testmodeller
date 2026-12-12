---
title: Evidence files for disaster recovery
type: adr
status: accepted
date: 2026-12-12
tags: [disaster-recovery, evidence, security, api]
related: [0032-disaster-recovery-module.md, 0044-dr-plan-is-created.md, 0045-mcp-tools-for-tra-and-dr.md]
---

# ADR 0080: Evidence files for disaster recovery

## Context

Recovery runs and DR tests keep a note, not files. Auditors ask for screenshots, logs and reports (#160).

## Decision

- **Table `dr_evidence`** (migration 0044): a file belongs to an IT service and to one run (optionally one step of
  it), DR test or action item. The bytes are in the database (`bytea`), so a database backup is an evidence backup and
  the tenant checks of the plan apply unchanged. Name, type, size, SHA-256, uploader and time are kept.
- **Allow-list by extension, checked against the bytes:** png, jpg/jpeg, gif, webp, pdf (their first bytes), txt, log,
  md, csv, json (UTF-8 without control characters). Nothing a browser would run: no html, svg, script or archive. The
  stored name loses any path and unusual characters. The content type is the one the extension gives, never the
  client's.
- **Limits:** 5 MiB per file, 25 files per item, 500 files and 200 MiB per service. Over a limit answers `422`
  (`413` for a file that is too large).
- **Never inline:** a download is `Content-Disposition: attachment`, `X-Content-Type-Options: nosniff` and
  `Content-Security-Policy: sandbox; default-src 'none'`. The UI never renders a file.
- **No virus scanner.** Files are not executed or rendered by the server; the allow-list and the byte checks keep
  active content out, but a PDF or image can still carry a payload for the person who opens it. Say so in the guide.
- **Tenancy:** the project is in the path; `targetId` arrives in the query, so the handler checks it with
  `require_tenant` and then against the same service; a file id is looked up together with the service id. A deleted
  test or action item takes its files along; deleting the plan removes everything (cascade).
- **Audit:** upload, download, delete and export are entries of the plan's audit trail (actor, action, file id), never
  the name or the content.
- **Evidence package:** `GET /projects/{id}/dr/evidence-package` is a zip of all files in folders by kind and item,
  plus `manifest.csv` with the SHA-256 of each; cells are neutralised against spreadsheet formulas.
- **Not in MCP:** evidence is added by a person.

## Consequences

- API additions (`openapi-dr.yaml`, tag `DrEvidence`): list, upload, download, delete, package.
- Large evidence belongs in a document store; the limits keep the database small.
