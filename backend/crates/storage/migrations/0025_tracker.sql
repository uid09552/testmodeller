-- Issue tracker connection of a project (Jira, Azure DevOps; ADR 0048) and the tickets created from
-- threats and controls. The secret (API token or personal access token) is sealed by the API crate's
-- SecretStore; only nonce and ciphertext are stored. The hook token is stored as a SHA-256 hash.
CREATE TABLE tracker_connections (
    project_id        uuid PRIMARY KEY REFERENCES projects (id) ON DELETE CASCADE,
    provider          text NOT NULL CHECK (provider IN ('jira-cloud', 'jira-server', 'azure-devops')),
    base_url          text NOT NULL,
    project_key       text NOT NULL,
    issue_type        text NOT NULL,
    username          text,
    done_states       text[] NOT NULL DEFAULT '{}',
    enabled           boolean NOT NULL DEFAULT true,
    secret_nonce      bytea NOT NULL,
    secret_ciphertext bytea NOT NULL,
    hook_hash         text NOT NULL,
    created_by        text,
    created_at        timestamptz NOT NULL DEFAULT now(),
    updated_at        timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE tracker_tickets (
    id             uuid PRIMARY KEY,
    project_id     uuid NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
    threat_id      uuid REFERENCES tm_threats (id) ON DELETE CASCADE,
    control_id     uuid REFERENCES tm_controls (id) ON DELETE CASCADE,
    external_id    text NOT NULL,
    url            text NOT NULL,
    status         text NOT NULL DEFAULT '',
    done           boolean NOT NULL DEFAULT false,
    last_synced_at timestamptz,
    last_error     text,
    created_by     text,
    created_at     timestamptz NOT NULL DEFAULT now(),
    updated_at     timestamptz NOT NULL DEFAULT now(),
    CHECK ((threat_id IS NULL) <> (control_id IS NULL))
);
CREATE UNIQUE INDEX tracker_tickets_threat_idx ON tracker_tickets (threat_id) WHERE threat_id IS NOT NULL;
CREATE UNIQUE INDEX tracker_tickets_control_idx ON tracker_tickets (control_id) WHERE control_id IS NOT NULL;
CREATE INDEX tracker_tickets_project_idx ON tracker_tickets (project_id, created_at, id);
