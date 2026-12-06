-- Comments on threats, controls, components and flows, with resolve and an assignee (ADR 0063).
-- One nullable foreign key per kind, so a comment goes with its target.
CREATE TABLE tm_comments (
    id              uuid PRIMARY KEY,
    threat_model_id uuid NOT NULL REFERENCES threat_models (id) ON DELETE CASCADE,
    threat_id       uuid REFERENCES tm_threats (id) ON DELETE CASCADE,
    control_id      uuid REFERENCES tm_controls (id) ON DELETE CASCADE,
    component_id    uuid REFERENCES tm_components (id) ON DELETE CASCADE,
    flow_id         uuid REFERENCES tm_flows (id) ON DELETE CASCADE,
    body            text NOT NULL CHECK (length(body) BETWEEN 1 AND 4000),
    author          text,
    assignee        text,
    resolved_at     timestamptz,
    resolved_by     text,
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now(),
    CHECK (num_nonnulls(threat_id, control_id, component_id, flow_id) = 1)
);
CREATE INDEX tm_comments_tm_idx ON tm_comments (threat_model_id, created_at);
