-- An IT service is a project (ADR 0033): the disaster recovery profile shares the project's id,
-- and the tenant, name and description come from the project.

-- Standalone services of the earlier design become projects with the same id.
INSERT INTO projects (id, name, description, tenant_id, created_at, updated_at)
SELECT id, name, NULLIF(description, ''), tenant_id, created_at, updated_at FROM dr_services;

ALTER TABLE dr_services ADD CONSTRAINT dr_services_project_fk
    FOREIGN KEY (id) REFERENCES projects (id) ON DELETE CASCADE;
DROP INDEX dr_services_tenant_idx;
ALTER TABLE dr_services DROP COLUMN tenant_id;
ALTER TABLE dr_services DROP COLUMN name;
ALTER TABLE dr_services DROP COLUMN description;
