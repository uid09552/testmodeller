-- Deleted test cases, kept for a few minutes so a delete can be undone (ADR 0074).
-- The row, its assignments, threat links and results are copied as JSON; restoring puts them back with their ids.
-- No foreign key: the copy outlives the rows. Old copies are removed whenever something is deleted.
CREATE TABLE trash (
    id         uuid PRIMARY KEY,
    tenant_id  text NOT NULL,
    kind       text NOT NULL CHECK (kind IN ('test_case')),
    payload    jsonb NOT NULL,
    deleted_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX trash_deleted_idx ON trash (deleted_at);
