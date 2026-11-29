Task: propose {{count}} set(s) of equivalence partitions for the variables of the model in the
context, so that test data can be derived from them.

Rules:
- Only use variables that exist in the model; use their exact names. Do not add variables.
- Derive partitions from the guards, actions and descriptions: one class per distinct behaviour,
  including invalid classes (`"valid": false`) that the system is expected to reject.
- Integer variables: classes are ranges with both `min` and `max` (inclusive, 64-bit) that do not
  overlap; use a wide bound such as -1000000 or 1000000 for "any smaller/larger value".
- String and boolean variables: classes list their `values` (strings or booleans).
- Class names are short and unique per variable, such as `adult`, `empty`, `negative`.
- At most 20 variables, 20 classes per variable, 20 values per class.

Return:
{"proposals": [{"rationale": "why these classes", "testData": {"variables": [
  {"name": "age", "partitions": [
    {"name": "minor", "valid": true, "min": 0, "max": 17},
    {"name": "negative", "valid": false, "min": -1000000, "max": -1}
  ]}
]}}]}
