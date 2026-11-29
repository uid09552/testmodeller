-- Disaster recovery (ADR 0032, docs/specification/10-disaster-recovery.md).
--
-- The tenant lives on the IT service row, as it lives on the project row for the test
-- hierarchy (ADR 0005). Items hang off a service and are always queried with its id.

CREATE TABLE dr_services (
    id          uuid PRIMARY KEY,
    tenant_id   text NOT NULL,
    name        text NOT NULL,
    description text NOT NULL DEFAULT '',
    owner       text NOT NULL DEFAULT '',
    criticality text NOT NULL DEFAULT 'tier3' CHECK (criticality IN ('tier1', 'tier2', 'tier3', 'tier4')),
    mtpd_minutes integer,
    rto_minutes  integer,
    rpo_minutes  integer,
    version     integer NOT NULL DEFAULT 1,
    created_by  text,
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now(),
    CHECK (rto_minutes IS NULL OR mtpd_minutes IS NULL OR rto_minutes <= mtpd_minutes)
);
CREATE INDEX dr_services_tenant_idx ON dr_services (tenant_id, created_at, id);

-- Elements, disruptions, runbooks, DR tests, action items and recovery runs. The shape of
-- `data` is owned by tm_domain::dr, which validates it before it is stored.
CREATE TABLE dr_items (
    id         uuid PRIMARY KEY,
    service_id uuid NOT NULL REFERENCES dr_services (id) ON DELETE CASCADE,
    kind       text NOT NULL CHECK (kind IN ('element', 'disruption', 'runbook', 'test', 'action_item', 'run')),
    data       jsonb NOT NULL,
    version    integer NOT NULL DEFAULT 1,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX dr_items_service_idx ON dr_items (service_id, kind, created_at, id);

-- Who did what, never the content. No foreign key: the trail outlives the service.
CREATE TABLE dr_audit (
    id         bigserial PRIMARY KEY,
    tenant_id  text NOT NULL,
    service_id uuid NOT NULL,
    actor      text,
    action     text NOT NULL,
    entity     text NOT NULL,
    entity_id  uuid,
    at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX dr_audit_service_idx ON dr_audit (tenant_id, service_id, at DESC);
