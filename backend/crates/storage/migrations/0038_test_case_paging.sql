-- Test cases at scale (ADR 0069): a stable number, the tenant on the row, indexes for the paged
-- tenant-wide list and a counter that enforces the per-tenant limit without counting rows.
ALTER TABLE test_cases ADD COLUMN tenant_id text;
ALTER TABLE test_cases ADD COLUMN number bigint GENERATED ALWAYS AS IDENTITY;

UPDATE test_cases t SET tenant_id = p.tenant_id
  FROM features f
  JOIN components c ON c.id = f.component_id
  JOIN projects p ON p.id = c.project_id
 WHERE f.id = t.feature_id;
ALTER TABLE test_cases ALTER COLUMN tenant_id SET NOT NULL;

CREATE UNIQUE INDEX test_cases_tenant_number_idx ON test_cases (tenant_id, number);
CREATE INDEX test_cases_tenant_name_idx ON test_cases (tenant_id, name, id);
CREATE INDEX test_cases_tenant_updated_idx ON test_cases (tenant_id, updated_at, id);
CREATE INDEX test_cases_tenant_status_idx ON test_cases (tenant_id, status);
CREATE INDEX test_cases_tenant_origin_idx ON test_cases (tenant_id, origin);
CREATE INDEX test_cases_tags_idx ON test_cases USING gin (tags);
CREATE INDEX assignments_case_idx ON assignments (test_case_id, created_at);

CREATE TABLE tenant_test_case_counts (
    tenant_id text PRIMARY KEY,
    n         bigint NOT NULL DEFAULT 0 CHECK (n >= 0)
);
INSERT INTO tenant_test_case_counts (tenant_id, n)
     SELECT tenant_id, count(*) FROM test_cases GROUP BY tenant_id;

CREATE FUNCTION tm_count_test_cases() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO tenant_test_case_counts (tenant_id, n) VALUES (NEW.tenant_id, 1)
      ON CONFLICT (tenant_id) DO UPDATE SET n = tenant_test_case_counts.n + 1;
  ELSE
    UPDATE tenant_test_case_counts SET n = n - 1 WHERE tenant_id = OLD.tenant_id;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER test_cases_count_ins AFTER INSERT ON test_cases
  FOR EACH ROW EXECUTE FUNCTION tm_count_test_cases();
CREATE TRIGGER test_cases_count_del AFTER DELETE ON test_cases
  FOR EACH ROW EXECUTE FUNCTION tm_count_test_cases();
