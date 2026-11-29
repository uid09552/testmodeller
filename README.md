# TestModeller

Model-based testing: draw a model of how a feature behaves, and generate the
test cases that cover it. States and transitions go on a canvas, test cases
hang off the states they exercise, and an AI assistant proposes both — nothing
it proposes is saved until you accept it.

![The model editor, with the project tree in the nav bar and test cases in the right-hand panel](docs/screenshots/02-model-editor.png)

**[Documentation](https://uid09552.github.io/testmodeller/)** ·
[Threat modeling guide](docs/guides/threat-modeling-guide.md) ·
[Disaster recovery guide](docs/guides/disaster-recovery-guide.md) ·
[Specification](docs/specification/) ·
[Decision records](docs/adr/) ·
[Agent guidance](AGENTS.md) ·
[UX agent](UX_AGENT.md)

## What it does

- **Model a feature** as states and transitions, with guards and actions on the
  transitions, validated as you edit (one initial state, reachability, dead
  ends, expression errors).
- **Attach test cases to states** in Given/When/Then form, categorised as unit,
  integration or feature and marked positive or negative. Each state shows its
  counts on the canvas, so coverage is visible without opening anything.
- **Generate test cases from a model** against a coverage criterion,
  deterministically for a given model, criterion and seed.
- **Ask an AI assistant** for scenarios, test cases or the states a flow is
  missing. Proposals arrive as cards with a rationale; accepting one records it
  through the API and then applies it. Claude, Ollama and any
  OpenAI-compatible endpoint are supported, configured in `.env`.
- **See coverage** per model, feature and component, and export to JSON, CSV or
  Gherkin.
- **Threat-model a project**: draw its architecture as components, data flows
  and exposure zones, get STRIDE threats suggested by rules, rate their risk
  (inherent, current, residual), plan and verify controls with evidence, and
  generate security tests. Baselines snapshot the model for review, and a
  report can be printed or exported. The AI assistant is off until you enable
  it per threat model.

![The data-flow diagram of a threat model, with exposure zones and trust-boundary crossings](docs/screenshots/10-threat-diagram.png)

- **Plan disaster recovery** for the same project, which is the IT service. A
  guide leads through eight stages (IT service, business impact, elements and
  dependencies, disruptions, strategies, runbooks, people and communication,
  test and plan). A matrix rates the business impact and suggests the maximum
  tolerable outage; a drag-and-drop diagram shows the deployment with restore
  order and single points of failure; the plan is checked against NIST SP 800-34
  and BSI 200-4, scored for readiness and approved as a version. When a disaster
  happens, a recovery run walks the responders through a copy of a runbook, step
  by step. An AI assistant drafts items for each stage and decides nothing: you
  accept or reject every proposal.

![The disaster recovery guide, with the plan pages below the project in the tree](docs/screenshots/26-dr-guide.png)

The [documentation](https://uid09552.github.io/testmodeller/) has a screenshot
tour.

## Running it

```bash
cp .env.example .env     # set POSTGRES_PASSWORD, TM_JWKS_URL, the OIDC_* values,
                         # and TM_AI_* for the AI provider
make up                  # builds and starts the gateway, frontend, backend and postgres
```

The app is on <http://localhost:8088>, served by an APISIX gateway. The gateway
is the only published port: it performs the OIDC handshake and attaches the
access token the backend validates, so neither the SPA nor the API is reachable
without signing in (see
[08 User management](docs/specification/08-usermanagement.md)). To connect your
identity provider and map the tenant and role claims, including nested ones
like `edge.siemens.cloud.tenant`, follow
[Configuring authentication](docs/guides/authentication-setup.md).

### Container images

The backend and the frontend are built and pushed to the GitHub Container Registry by
[`.github/workflows/docker.yml`](.github/workflows/docker.yml):

| Image | Content |
| --- | --- |
| `ghcr.io/uid09552/testmodeller/backend` | The Rust API (release build, no `--dev-mode`) |
| `ghcr.io/uid09552/testmodeller/frontend` | nginx with the Angular app; `BACKEND_ORIGIN` points it at the API |

A push to `main` publishes `:main`, `:latest` and `:sha-<short>`; a tag `v1.2.3` publishes `:1.2.3` and `:1.2`.
A pull request only builds the images. The first push creates each package as private: set its visibility on
GitHub (package settings) to let others pull it, then `docker pull ghcr.io/uid09552/testmodeller/backend:latest`.
The gateway is the stock `apache/apisix` image with `gateway/` mounted, so it has no image of its own.

### Kubernetes (Helm)

[`deploy/helm/testmodeller`](deploy/helm/testmodeller) installs backend, frontend, the OIDC gateway and (optionally) a
PostgreSQL on Kubernetes. A tag `v1.2.3` publishes the chart `.tgz`, `values-1.2.3.yaml` (pointing at the images of
that tag) and the chart in the OCI registry. See [deploy/README.md](deploy/README.md).

### Developing

```bash
make dev      # backend + throwaway database (needs Docker); JWT validation off
make dev-fe   # Angular dev server on :4200, proxied to the backend
```

`--dev-mode` skips JWT validation and treats every request as an `Editor` in
the `dev` tenant, so no identity provider is needed to develop. It comes from
the `dev-mode` cargo feature, which is on by default; the Docker image builds
with `--no-default-features`, so the released binary has no `--dev-mode`
database and no Docker client in it. `make dev` does not read `.env`; pass the
AI provider on the command line:

```bash
TM_AI_PROVIDER=ollama TM_AI_MODEL=llama3.1 make dev
```

| Target | What it does |
| --- | --- |
| `make dev` / `make dev-fe` | Run the backend / the Angular dev server |
| `make check` | `cargo fmt --check` and `cargo clippy -D warnings` |
| `make test` | Backend unit and doc tests |
| `make test-fe` | Frontend unit tests |
| `make build-fe` | Production build of the Angular app |
| `make screenshots` | Regenerate the documentation screenshots (runs the backend against a throwaway database, so it needs Docker) |
| `make up` / `make down` | Start / stop the container stack |
| `make logs` / `make ps` | Follow logs / show container status |
| `make down-volumes` | Stop the stack and delete the database volume |

## Layout

```
.
├── AGENTS.md                  # Entry point for AI agents
├── UX_AGENT.md                # Contract of the UX agents (Copilot and Claude)
├── DESIGN.md                  # Material Design (Angular Material) rules for the UI
├── .github/
│   ├── workflows/             # CI, and the GitHub Pages deployment
│   ├── agents/                # Custom agents for Copilot (dev, review, spec, UX, disaster recovery)
│   ├── instructions/          # File-scoped instructions
│   ├── prompts/               # Reusable prompts
│   └── skills/                # Development skills (incl. disaster-recovery, ux)
├── .claude/                   # Claude Code: agents (ux), skills, commands
├── docs/                      # Published to GitHub Pages
│   ├── index.md               # Documentation home
│   ├── specification/         # What to build (openapi.yaml is the contract;
│   │                          #   openapi-dr.yaml is the disaster recovery contract)
│   ├── architecture/          # How it is built
│   ├── guides/                # Coding, workflow, threat modeling, disaster recovery
│   ├── adr/                   # Architecture decision records
│   ├── disaster-recovery/     # OKF knowledge base: NIST SP 800-34, BSI 200-4, guide implementation
│   └── screenshots/           # Generated; see make screenshots
├── backend/                   # Rust workspace
│   └── crates/{domain,generation,ai,storage,api}   # domain/dr*.rs, ai/dr.rs: disaster recovery
├── frontend/                  # Angular app (features/disaster-recovery)
└── gateway/                   # APISIX config (OIDC handshake, routing)
```

## Contributing

Read the [workflow guide](docs/guides/workflow.md) first. Two rules matter more
than the rest:

1. **Specification first.** Change the relevant file in `docs/specification/`
   in the same commit as the code.
2. **The API contract is fixed.** `docs/specification/openapi.yaml` is the
   source of truth and is not changed without agreement; backend and frontend
   implement it as written.

Before opening a pull request: `make check`, `make test`, `make test-fe`. If
the change is visible in the UI, `make screenshots` too, so the documentation
does not drift.

## Status

The backend implements the specification: the full API, test generation, AI
proposals, threat modeling, disaster recovery planning and recovery runs, JWT
validation and tenant separation.

The frontend reads and writes everything through the API; nothing is kept in
the browser. The coverage dashboard and the AI proposals list still show
placeholder data and are not wired to the API yet. The
[documentation](https://uid09552.github.io/testmodeller/#status) has the
breakdown.

## Licence

None yet: `Cargo.toml` still says `UNLICENSED`, so the code is all rights
reserved and nobody may redistribute it. Publishing it as open source means
choosing a licence first, adding a `LICENSE` file and updating the workspace
metadata to match.
