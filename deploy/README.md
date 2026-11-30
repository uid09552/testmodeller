# Deploying TestModeller on Kubernetes

The chart in [`helm/testmodeller`](helm/testmodeller) installs the backend, the frontend and the APISIX gateway
(which does the OIDC login and is the only entry point), and optionally a PostgreSQL for evaluation. Decision:
[ADR 0041](../docs/adr/0041-helm-chart-and-release-package.md).

## Install a release

A tag `v1.2.3` publishes on the GitHub release: `testmodeller-1.2.3.tgz`, `values-1.2.3.yaml` (the images of that
tag) and a checksum file. The chart is also in the OCI registry.

```bash
helm install testmodeller oci://ghcr.io/uid09552/testmodeller/charts/testmodeller --version 1.2.3 \
  -n testmodeller --create-namespace -f values-1.2.3.yaml -f my-values.yaml
```

`my-values.yaml` holds at least:

```yaml
config:
  auth:
    jwksUrl: https://idp.example.com/realms/testmodeller/protocol/openid-connect/certs
  gateway:
    oidcDiscovery: https://idp.example.com/realms/testmodeller/.well-known/openid-configuration
    redirectUri: https://testmodeller.example.com/callback
  ai:
    provider: ollama                  # claude | ollama | openai-compatible | none
    model: llama3.1
    baseUrl: http://ollama.ai.svc:11434/v1
ingress:
  enabled: true
  host: testmodeller.example.com
secrets:
  existingSecret: testmodeller-secrets   # see below
```

If the packages are private, create a pull secret and set `image.pullSecrets: [{ name: ghcr-pull }]`.

## Settings and secrets

| Where | Values | Rendered into |
| --- | --- | --- |
| `config.ai.*` | provider, model, baseUrl, maxTokens, jobRetentionDays, proposalRetentionDays | ConfigMap `<release>-config` (`TM_AI_*`) |
| `config.server.*` | logLevel, dbMaxConnections, corsOrigin, publicUrl, webhookAllowPrivate | same |
| `config.auth.*` | jwksUrl, tenantClaim, roleClaim, issuer, audience, mcpOauthIssuer | same |
| `config.gateway.*` | oidcDiscovery, realm, redirectUri, postLogoutRedirectUri | ConfigMap `<release>-gateway` (`OIDC_*`) |
| `secrets.*` | see below | Secret |

A change to a ConfigMap or the Secret restarts the pods on the next `helm upgrade` (the AI provider is read at startup).

Secrets are never in a ConfigMap. Let the chart create them from `secrets.values`, or, in production, create the
Secret yourself and name it in `secrets.existingSecret`. Keys: `databasePassword` (bundled PostgreSQL) or
`databaseUrl` (external database), `aiApiKey` (needed for Claude), `secretKey`, `oidcClientId`, `oidcClientSecret`,
`oidcSessionSecret`.

```bash
kubectl -n testmodeller create secret generic testmodeller-secrets \
  --from-literal=databasePassword="$(openssl rand -base64 24)" \
  --from-literal=oidcClientId=… --from-literal=oidcClientSecret=… \
  --from-literal=oidcSessionSecret="$(openssl rand -hex 32)" \
  --from-literal=aiApiKey=…
```

## Database

`postgresql.enabled=true` (default) starts one PostgreSQL pod with a volume (`postgresql.persistence.size`); good to
try it out. For production set `postgresql.enabled=false` and give `databaseUrl` (`postgres://user:pass@host/db`).

## Upgrade, test, uninstall

```bash
helm upgrade testmodeller <chart> -n testmodeller -f values-1.2.4.yaml -f my-values.yaml
helm test testmodeller -n testmodeller
helm uninstall testmodeller -n testmodeller   # the database volume stays
```

## Working on the chart

```bash
helm lint deploy/helm/testmodeller -f deploy/helm/testmodeller/ci/minimal-values.yaml --strict
```

`deploy/helm/testmodeller/files/` is a copy of `gateway/`; change both (CI checks they match).
