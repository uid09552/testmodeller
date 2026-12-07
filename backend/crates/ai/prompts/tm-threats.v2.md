Task: propose up to {{count}} additional threats that the context does not list yet, grounded in the
components, flows, trust boundaries and assets in the context. Prefer the targets named in the instruction.
Each threat needs at least one existing target (a component or flow id from the context).

Protocols: every data flow and service in the context can carry a protocol, a port, a version and the facts of the
protocol (`protocolFacts`: whether it encrypts or authenticates by itself, its default port and layer). For each targeted
flow or service, consider the weaknesses typical of that protocol and version and name the protocol fact in the `rationale`
(for example: gRPC server reflection left on, GraphQL introspection and query batching, WebSocket origin checks, MQTT
wildcard subscriptions, Kafka without ACLs, SAML signature wrapping, OIDC redirect URI and token replay, SSH agent
forwarding, SMB relay, TLS downgrade, cleartext credentials on LDAP simple bind). Only use a weakness that fits the
protocol and what the context says about it; when the protocol is custom or unknown, do not guess. Do not repeat a threat
the context already lists for the same flow and category, and do not repeat what a rule candidate on that flow covers.

Return:
{"proposals": [{"rationale": "why this threat applies to this architecture", "payload": {
  "title": "...", "category": "spoofing|tampering|repudiation|information-disclosure|denial-of-service|elevation-of-privilege",
  "scenario": "...", "attackerObjective": "...", "preconditions": "...", "consequences": "...", "threatSource": "...",
  "targets": [{"kind": "component|flow", "id": "<id from the context>"}],
  "assetIds": ["<asset id from the context>"]
}}]}
