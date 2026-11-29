ALTER TABLE dr_services DROP CONSTRAINT dr_services_project_fk;
ALTER TABLE dr_services ADD COLUMN tenant_id text;
ALTER TABLE dr_services ADD COLUMN name text;
ALTER TABLE dr_services ADD COLUMN description text NOT NULL DEFAULT '';
UPDATE dr_services d SET tenant_id = p.tenant_id, name = p.name FROM projects p WHERE p.id = d.id;
ALTER TABLE dr_services ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE dr_services ALTER COLUMN name SET NOT NULL;
CREATE INDEX dr_services_tenant_idx ON dr_services (tenant_id, created_at, id);
