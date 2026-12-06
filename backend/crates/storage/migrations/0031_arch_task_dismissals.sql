-- Architecture tasks that were dismissed with a reason (ADR 0055). Tasks themselves are computed.
CREATE TABLE tm_arch_task_dismissals (
    threat_model_id uuid NOT NULL REFERENCES threat_models (id) ON DELETE CASCADE,
    component_id    uuid NOT NULL REFERENCES tm_components (id) ON DELETE CASCADE,
    rule_id         text NOT NULL,
    reason          text NOT NULL,
    decided_by      text,
    created_at      timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (component_id, rule_id)
);
CREATE INDEX tm_arch_task_dismissals_tm_idx ON tm_arch_task_dismissals (threat_model_id);
