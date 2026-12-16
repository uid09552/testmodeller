---
title: CI connection for test results
type: adr
status: accepted
date: 2026-12-12
tags: [test-results, ci, security, api]
related: [0018-upload-keys.md, 0028-webhooks.md, 0048-issue-tracker.md, 0073-result-trends.md]
---

# ADR 0079: CI connection for test results

## Context

Results are uploaded as files, or posted by a CI job with an upload key. Teams that run tests in GitHub Actions or
Azure Pipelines would rather connect the pipeline than add an upload step to each (#154).

## Decision

- **One connection per project** (`ci_connections`, migration 0043): provider (`github-actions`, `azure-pipelines`),
  optional own server (`baseUrl`: GitHub Enterprise, Azure DevOps Server), `repository` (`owner/repo`,
  `organization/project`), `artifactName`, `format` (`junit` or `cucumber`), `enabled`.
- **Token:** sealed like the tracker's (nonce and ciphertext), write-only, never returned or logged.
- **Fetch:** GitHub lists the newest unexpired artefact of that name; Azure takes the newest completed build and asks
  for its artefact. The archive (zip, at most 32 MiB) is read; `.xml` (JUnit) or `.json` (Cucumber) files in it, at most
  50 of at most 10 MiB each when unpacked, are imported through the same code as the upload
  (`import_bytes`: matching, de-duplication, webhook). Each file is a run; its `source` is
  `<provider> <repository>: <file>`. A run imported before records nothing, and the artefact (or build) read last is
  remembered so it is not downloaded twice.
- **SSRF and secrets:** like webhooks and the tracker: `https` and public addresses only (private ones only under the
  development policy), the vetted address is connected to. Redirects, which GitHub uses for the signed storage URL,
  are followed by hand with at most three hops, every hop vetted again, and **the token goes only to the host of the
  first URL**, never to the host a redirect names. A body over the limit is an error, not a cut file.
- **When:** `POST /projects/{id}/ci/sync` and a background job every ten minutes for enabled connections. The result
  (`imported`, `unchanged`, `failed` with a sentence that names no secret) is on the connection.
- **Tenancy:** the project is in the path, so the tenant guard covers it; nothing else arrives as an id.
- **Audit:** the connection's changes and syncs are recorded by the audit log (ADR 0077), without content.

## Consequences

- No webhook from CI and no per-run trigger: a result is as fresh as the last sync (at most ten minutes, or on demand).
- Only the newest artefact is read; a run that finished and was replaced before a sync is missed (publish one
  artefact per run, or sync more often).
- More providers (GitLab, Jenkins) need a new `list` and `download` pair in `ci.rs`.

## Timeout

Each request to the CI server (and each redirect hop) may take `TM_CI_TIMEOUT_SECS` seconds, default 60, allowed 5 to 600
(`--ci-timeout-secs`; Helm `config.server.ciTimeoutSecs`). A request over the limit fails the read with "the server did not
answer in time", shown on the connection. A slow server or a large artefact needs a higher value.
