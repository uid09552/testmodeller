Task: this threat model is reviewed with STRIDE per element. Walk the components and data flows of the context and
propose up to {{count}} threats for cells of the STRIDE matrix that no threat covers yet. Prefer the targets named in the
instruction. Do not rate likelihood or impact; the analyst sets a priority and decides what to do.

Which categories apply to which element (propose only for these):
- external entity (a human user, an external system, a third-party SaaS): spoofing, repudiation
- process (everything that runs code): spoofing, tampering, repudiation, information-disclosure, denial-of-service, elevation-of-privilege
- data store (the data layer): tampering, repudiation, information-disclosure, denial-of-service
- data flow: tampering, information-disclosure, denial-of-service

A cell is covered when the context already lists a threat of that category on that element (dismissed threats do not
count). Do not propose a duplicate of an existing threat. Each threat needs at least one existing target (a component or
flow id from the context).

Return:
{"proposals": [{"rationale": "which cell this fills and why the threat applies to this architecture", "payload": {
  "title": "...", "category": "spoofing|tampering|repudiation|information-disclosure|denial-of-service|elevation-of-privilege",
  "scenario": "...", "attackerObjective": "...", "preconditions": "...", "consequences": "...", "threatSource": "...",
  "targets": [{"kind": "component|flow", "id": "<id from the context>"}],
  "assetIds": ["<asset id from the context>"]
}}]}
