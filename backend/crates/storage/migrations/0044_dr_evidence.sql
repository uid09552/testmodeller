-- Evidence files of a disaster recovery plan (ADR 0080): screenshots, logs and reports attached to a run
-- (optionally one step of it), a DR test or an action item. The bytes live in the database, so a backup
-- of the database is a backup of the evidence; they are never executed or rendered, only served as downloads.
CREATE TABLE dr_evidence (
    id           uuid PRIMARY KEY,
    service_id   uuid NOT NULL REFERENCES dr_services (id) ON DELETE CASCADE,
    target_kind  text NOT NULL CHECK (target_kind IN ('run', 'test', 'action_item')),
    target_id    uuid NOT NULL,
    step_id      uuid,
    name         text NOT NULL,
    content_type text NOT NULL,
    size_bytes   integer NOT NULL CHECK (size_bytes > 0),
    sha256       text NOT NULL,
    data         bytea NOT NULL,
    uploaded_by  text,
    created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX dr_evidence_target_idx ON dr_evidence (service_id, target_kind, target_id, created_at);
