-- Notifications centre and reminders (ADR 0081). What needs attention is computed from the data when it is asked
-- for; only the per-user read state and the daily reminder marker are stored.
CREATE TABLE notification_reads (
    tenant_id text NOT NULL,
    user_sub  text NOT NULL,
    item_key  text NOT NULL,
    read_at   timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, user_sub, item_key)
);

-- One reminder run per project and day, so a restart or a second instance does not send twice.
CREATE TABLE reminder_runs (
    project_id uuid NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
    day        date NOT NULL,
    PRIMARY KEY (project_id, day)
);
