DROP INDEX IF EXISTS states_shared_state_idx;
ALTER TABLE states DROP COLUMN IF EXISTS shared_state;
