-- A table of values on a test case; expansion makes one concrete test per row (ADR 0076).
ALTER TABLE test_cases ADD COLUMN data_table jsonb;
