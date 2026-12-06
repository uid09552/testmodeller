-- A control that was created from a built-in pattern remembers which one (ADR 0054).
CREATE TABLE tm_control_patterns (
    control_id  uuid PRIMARY KEY REFERENCES tm_controls (id) ON DELETE CASCADE,
    pattern_key text NOT NULL
);
