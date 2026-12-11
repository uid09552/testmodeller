-- Who changed what and when, for every area (ADR 0077). Never content, never secrets: only the kind of
-- change, the entity kind and its id. No foreign keys: the trail outlives what it describes.
CREATE TABLE audit_log (
    id        bigserial PRIMARY KEY,
    tenant_id text NOT NULL,
    actor     text,
    area      text NOT NULL,
    action    text NOT NULL,
    entity    text NOT NULL,
    entity_id uuid,
    at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_log_tenant_idx ON audit_log (tenant_id, at DESC, id DESC);
CREATE INDEX audit_log_actor_idx ON audit_log (tenant_id, actor, at DESC);
