-- Shared state key of a state (ADR 0030): states of models of one feature with the same key
-- are one junction when the models are composed.
ALTER TABLE states ADD COLUMN shared_state text;
CREATE INDEX states_shared_state_idx ON states (shared_state) WHERE shared_state IS NOT NULL;
