-- Attack trees (ADR 0061): a threat can be a way to reach another threat (its goal).
-- Deleting the goal leaves its children as roots.
ALTER TABLE tm_threats
    ADD COLUMN parent_id uuid REFERENCES tm_threats(id) ON DELETE SET NULL,
    ADD COLUMN child_operator text NOT NULL DEFAULT 'or' CHECK (child_operator IN ('and', 'or')),
    ADD CONSTRAINT tm_threats_not_own_parent CHECK (parent_id IS NULL OR parent_id <> id);

CREATE INDEX tm_threats_parent_idx ON tm_threats (parent_id) WHERE parent_id IS NOT NULL;
