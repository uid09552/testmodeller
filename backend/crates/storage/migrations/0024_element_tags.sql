-- Free-text tags (labels) on every kind of element (ADR 0046). Features and test cases
-- have had them since 0001; projects (which are also the IT service of the disaster
-- recovery plan, ADR 0033), components, models and threat models get them here.
ALTER TABLE projects       ADD COLUMN tags text[] NOT NULL DEFAULT '{}';
ALTER TABLE components     ADD COLUMN tags text[] NOT NULL DEFAULT '{}';
ALTER TABLE models         ADD COLUMN tags text[] NOT NULL DEFAULT '{}';
ALTER TABLE threat_models  ADD COLUMN tags text[] NOT NULL DEFAULT '{}';
