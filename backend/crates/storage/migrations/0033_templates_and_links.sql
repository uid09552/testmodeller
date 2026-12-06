-- Component type "linked-threat-model", the link itself, and the template library (ADR 0058).
ALTER TABLE tm_components DROP CONSTRAINT tm_components_component_type_check;
ALTER TABLE tm_components ADD CONSTRAINT tm_components_component_type_check CHECK (component_type IN (
    'web-frontend', 'mobile-app', 'desktop-client', 'browser-extension', 'api-gateway', 'api',
    'message-broker', 'webhook', 'external-connector', 'service', 'worker', 'scheduler',
    'serverless-function', 'relational-database', 'object-storage', 'cache', 'search-index',
    'file-store', 'backup', 'identity-provider', 'authorization-service', 'secrets-manager',
    'key-management', 'audit-service', 'cloud-service', 'container-platform', 'cicd-pipeline',
    'third-party-saas', 'library', 'human-user', 'external-system', 'linked-threat-model'));
ALTER TABLE tm_components ADD COLUMN linked_threat_model_id uuid REFERENCES threat_models (id) ON DELETE SET NULL;
-- What the other model looked like when it was linked, to say that it changed.
ALTER TABLE tm_components ADD COLUMN linked_seen_at timestamptz;

CREATE TABLE tm_templates (
    id          uuid PRIMARY KEY,
    tenant_id   text NOT NULL,
    name        text NOT NULL,
    description text,
    payload     jsonb NOT NULL,
    created_by  text,
    created_at  timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, name)
);
