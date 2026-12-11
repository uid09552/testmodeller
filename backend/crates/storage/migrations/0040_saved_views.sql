-- Named, shared filter views of a project's lists (ADR 0075). The state is opaque JSON the UI understands
-- (filters, grouping, sort, columns); applying a view never changes data.
CREATE TABLE saved_views (
    id         uuid PRIMARY KEY,
    project_id uuid NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
    area       text NOT NULL,
    name       text NOT NULL,
    state      jsonb NOT NULL,
    created_by text,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (project_id, area, name)
);
