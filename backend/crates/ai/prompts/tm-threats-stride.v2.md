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

Protocols: every data flow and service in the context can carry a protocol, a port, a version and the facts of the
protocol (`protocolFacts`: whether it encrypts or authenticates by itself, its default port and layer). For each targeted
flow or service, consider the weaknesses typical of that protocol and version and name the protocol fact in the `rationale`
(for example: gRPC server reflection left on, GraphQL introspection and query batching, WebSocket origin checks, MQTT
wildcard subscriptions, Kafka without ACLs, SAML signature wrapping, OIDC redirect URI and token replay, SSH agent
forwarding, SMB relay, TLS downgrade, cleartext credentials on LDAP simple bind). Only use a weakness that fits the
protocol and what the context says about it; when the protocol is custom or unknown, do not guess. Do not repeat a threat
the context already lists for the same flow and category, and do not repeat what a rule candidate on that flow covers.

Return:
{"proposals": [{"rationale": "which cell this fills and why the threat applies to this architecture", "payload": {
  "title": "...", "category": "spoofing|tampering|repudiation|information-disclosure|denial-of-service|elevation-of-privilege",
  "scenario": "...", "attackerObjective": "...", "preconditions": "...", "consequences": "...", "threatSource": "...",
  "targets": [{"kind": "component|flow", "id": "<id from the context>"}],
  "assetIds": ["<asset id from the context>"]
}}]}
