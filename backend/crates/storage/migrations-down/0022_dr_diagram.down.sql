DELETE FROM dr_items WHERE kind = 'diagram';
ALTER TABLE dr_items DROP CONSTRAINT dr_items_kind_check;
ALTER TABLE dr_items ADD CONSTRAINT dr_items_kind_check CHECK (kind IN (
    'element', 'disruption', 'runbook', 'test', 'action_item', 'run',
    'dependency', 'business_impact', 'strategy', 'role', 'communication_rule', 'plan_version'));
