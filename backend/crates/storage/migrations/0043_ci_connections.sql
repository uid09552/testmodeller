-- CI connection of a project (ADR 0079): where the latest JUnit or Cucumber artefact of a pipeline is fetched from.
-- The token is sealed by the API crate's SecretStore; only nonce and ciphertext are stored and it is never returned.
CREATE TABLE ci_connections (
    project_id        uuid PRIMARY KEY REFERENCES projects (id) ON DELETE CASCADE,
    provider          text NOT NULL CHECK (provider IN ('github-actions', 'azure-pipelines')),
    base_url          text,
    repository        text NOT NULL,
    artifact_name     text NOT NULL,
    format            text NOT NULL CHECK (format IN ('junit', 'cucumber')),
    enabled           boolean NOT NULL DEFAULT true,
    secret_nonce      bytea NOT NULL,
    secret_ciphertext bytea NOT NULL,
    last_artifact     text,
    last_synced_at    timestamptz,
    last_status       text,
    last_error        text,
    created_by        text,
    created_at        timestamptz NOT NULL DEFAULT now(),
    updated_at        timestamptz NOT NULL DEFAULT now()
);
