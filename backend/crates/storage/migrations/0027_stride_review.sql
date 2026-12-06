-- STRIDE walkthrough and priority (ADR 0050).
-- A hand-set priority of a threat, used instead of likelihood times impact in a STRIDE review.
ALTER TABLE tm_threats
    ADD COLUMN priority text CHECK (priority IN ('high', 'medium', 'low'));

-- A decision on a cell of the STRIDE matrix is either "not applicable" (a reason is required) or
-- "considered, no threat" (a note is optional).
ALTER TABLE tm_stride_na
    ADD COLUMN outcome text NOT NULL DEFAULT 'not-applicable'
        CHECK (outcome IN ('not-applicable', 'considered'));
ALTER TABLE tm_stride_na DROP CONSTRAINT tm_stride_na_reason_check;
ALTER TABLE tm_stride_na
    ADD CONSTRAINT tm_stride_na_reason_check
        CHECK (outcome = 'considered' OR length(btrim(reason)) > 0);
