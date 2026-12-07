-- Protocol catalogue and services (ADR 0065, ADR 0066).
-- tm_flows.protocol holds a catalogue key or 'custom'; values written before this migration are matched to the
-- catalogue when they are read (domain::threat::protocols::normalize) and rewritten on the next save.

CREATE TABLE tm_services (
    id              uuid PRIMARY KEY,
    threat_model_id uuid NOT NULL REFERENCES threat_models (id) ON DELETE CASCADE,
    component_id    uuid NOT NULL REFERENCES tm_components (id) ON DELETE CASCADE,
    name            text NOT NULL,
    protocol        text,
    protocol_text   text,
    port            integer CHECK (port BETWEEN 1 AND 65535),
    exposure        text NOT NULL CHECK (exposure IN ('internal', 'partner', 'internet', 'management')),
    authentication  text NOT NULL DEFAULT 'unknown',
    purpose         text NOT NULL DEFAULT 'business' CHECK (purpose IN ('business', 'admin', 'health', 'debug')),
    origin          text NOT NULL DEFAULT 'manual' CHECK (origin IN ('manual', 'ai')),
    ai_source       text,
    version         integer NOT NULL DEFAULT 1,
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now(),
    UNIQUE (component_id, name)
);
CREATE INDEX tm_services_tm_idx ON tm_services (threat_model_id);

ALTER TABLE tm_flows
    ADD COLUMN protocol_text      text,
    ADD COLUMN port               integer CHECK (port BETWEEN 1 AND 65535),
    ADD COLUMN protocol_version   text,
    ADD COLUMN target_service_id  uuid REFERENCES tm_services (id) ON DELETE SET NULL;
