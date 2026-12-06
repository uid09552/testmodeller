-- The unmodelled changes found by the last drift comparison of a threat model (ADR 0057).
CREATE TABLE tm_drift_findings (
    threat_model_id uuid PRIMARY KEY REFERENCES threat_models (id) ON DELETE CASCADE,
    compared_at     timestamptz NOT NULL DEFAULT now(),
    source_format   text NOT NULL,
    findings        jsonb NOT NULL
);
