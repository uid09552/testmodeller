-- STRIDE as an alternative method to the risk analysis (ADR 0049). Existing models stay TRA.
ALTER TABLE threat_models
    ADD COLUMN method text NOT NULL DEFAULT 'tra' CHECK (method IN ('tra', 'stride'));

-- A decision that a STRIDE category does not apply to a component or flow, with its reason.
CREATE TABLE tm_stride_na (
    id              uuid PRIMARY KEY,
    threat_model_id uuid NOT NULL REFERENCES threat_models (id) ON DELETE CASCADE,
    component_id    uuid REFERENCES tm_components (id) ON DELETE CASCADE,
    flow_id         uuid REFERENCES tm_flows (id) ON DELETE CASCADE,
    category        text NOT NULL,
    reason          text NOT NULL CHECK (length(btrim(reason)) > 0),
    decided_by      text,
    created_at      timestamptz NOT NULL DEFAULT now(),
    CHECK ((component_id IS NULL) <> (flow_id IS NULL))
);
CREATE UNIQUE INDEX tm_stride_na_component_idx ON tm_stride_na (component_id, category) WHERE component_id IS NOT NULL;
CREATE UNIQUE INDEX tm_stride_na_flow_idx ON tm_stride_na (flow_id, category) WHERE flow_id IS NOT NULL;
CREATE INDEX tm_stride_na_model_idx ON tm_stride_na (threat_model_id);
