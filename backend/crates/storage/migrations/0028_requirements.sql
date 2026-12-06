-- Requirement catalogues (standards and benchmarks) per tenant and their mapping to a threat model (ADR 0052).
CREATE TABLE requirement_catalogs (
    id         uuid PRIMARY KEY,
    tenant_id  text NOT NULL,
    name       text NOT NULL CHECK (length(btrim(name)) > 0),
    standard   text NOT NULL,
    kind       text NOT NULL CHECK (kind IN ('requirements', 'benchmark')),
    version    text,
    created_by text,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX requirement_catalogs_tenant_idx ON requirement_catalogs (tenant_id);

CREATE TABLE requirement_items (
    id              uuid PRIMARY KEY,
    catalog_id      uuid NOT NULL REFERENCES requirement_catalogs (id) ON DELETE CASCADE,
    position        integer NOT NULL,
    ref             text NOT NULL CHECK (length(btrim(ref)) > 0),
    text            text NOT NULL,
    level           integer CHECK (level IN (1, 2)),
    component_types text[] NOT NULL DEFAULT '{}',
    UNIQUE (catalog_id, ref)
);

CREATE TABLE tm_requirement_map (
    id              uuid PRIMARY KEY,
    threat_model_id uuid NOT NULL REFERENCES threat_models (id) ON DELETE CASCADE,
    item_id         uuid NOT NULL REFERENCES requirement_items (id) ON DELETE CASCADE,
    status          text NOT NULL DEFAULT 'open'
        CHECK (status IN ('compliant', 'non-compliant', 'open', 'recommended', 'unable-to-test')),
    note            text,
    threat_ids      uuid[] NOT NULL DEFAULT '{}',
    control_ids     uuid[] NOT NULL DEFAULT '{}',
    updated_by      text,
    updated_at      timestamptz NOT NULL DEFAULT now(),
    UNIQUE (threat_model_id, item_id)
);
CREATE INDEX tm_requirement_map_item_idx ON tm_requirement_map (item_id);
