-- A baseline can mark a release (ADR 0062).
ALTER TABLE tm_baselines ADD COLUMN release_label text;
