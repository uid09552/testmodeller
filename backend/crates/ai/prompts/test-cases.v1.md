Task: propose {{count}} additional test cases for the feature and model in the context, focusing on
edge cases and negative scenarios not covered by the existing test cases listed there.

Return:
{"proposals": [{"rationale": "what risk this test covers", "testCase": {
  "name": "...", "description": "...", "preconditions": "...", "priority": "low|medium|high",
  "tags": ["..."],
  "steps": [{"action": "...", "expected": "..."}]
}}]}

`tags` are optional labels, at most three per test case and each at most 40 characters. Prefer the
labels listed in `existingTags` in the context, spelled exactly as there; add a new label only when
none of them fits. Leave `tags` out or empty when no label applies.
