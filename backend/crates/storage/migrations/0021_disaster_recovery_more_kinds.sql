-- More item kinds of an IT service (ADR 0032, round 2).
ALTER TABLE dr_items DROP CONSTRAINT dr_items_kind_check;
ALTER TABLE dr_items ADD CONSTRAINT dr_items_kind_check CHECK (kind IN (
    'element', 'disruption', 'runbook', 'test', 'action_item', 'run',
    'dependency', 'business_impact', 'strategy', 'role', 'communication_rule', 'plan_version'));
