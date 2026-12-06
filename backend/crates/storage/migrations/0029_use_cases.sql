-- Use cases of a threat model: an actor's steps, each optionally on a component or a data flow (ADR 0053).
CREATE TABLE tm_use_cases (
    id              uuid PRIMARY KEY,
    threat_model_id uuid NOT NULL REFERENCES threat_models (id) ON DELETE CASCADE,
    name            text NOT NULL,
    actor           text,
    steps           jsonb NOT NULL DEFAULT '[]',
    asset_ids       uuid[] NOT NULL DEFAULT '{}',
    created_by      text,
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX tm_use_cases_tm_idx ON tm_use_cases (threat_model_id, created_at);
