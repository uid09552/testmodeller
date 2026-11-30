# 41. Helm chart in deploy/, published with every version tag

Date: 2026-11-29

## Status

Accepted

## Context

The stack ran only with `compose.yaml`, built from source ([ADR 0002](0002-container-deployment.md)). The images
are already pushed to ghcr.io on a tag, but nothing installed them on Kubernetes, and the AI provider and the other
settings ([ADR 0007](0007-ai-provider-from-environment.md)) had no place outside a `.env` file.

## Decision

- A Helm chart lives in `deploy/helm/testmodeller`: backend, frontend and the APISIX gateway (the only entry point,
  as in compose), and an optional single-node PostgreSQL StatefulSet for evaluation. Production uses an external
  database (`postgresql.enabled=false`, `secrets.values.databaseUrl`).
- Non-secret settings (AI provider, model, base URL, retention, claims, log level) are in a ConfigMap rendered from
  `config.*`; secrets are in a Secret the chart creates or one the user names (`secrets.existingSecret`). A checksum
  annotation restarts the pods when either changes, because the AI provider is read at startup.
- The gateway files are a copy of `gateway/` in the chart (Helm cannot read outside the chart); CI fails when they differ.
- A `v*` tag publishes, next to the source zip, the chart package, a `values-<version>.yaml` that points at the
  backend and frontend images of that tag, checksums, and the chart as an OCI artifact in ghcr.io. The release waits
  until the images of the tag exist.

## Consequences

- Two places describe the stack (compose and the chart); a change to a setting touches both.
- Charts and images share one version; the chart's `appVersion` is the default image tag.
