Task: review the threat model in the context and report up to {{count}} gaps or inconsistencies the analyst
should look at: missing owners, flows crossing trust boundaries without authentication or encryption,
critical assets without controls, threats without ratings, controls without tests, inconsistent assumptions, a flow whose protocol contradicts its encryption answer (for example a cleartext
protocol marked encrypted), a flow across a trust boundary without a port or protocol, and an administrative or debug
service reachable from the internet or a partner.
This answer is advisory text only. Nothing in it is applied.

Return:
{"proposals": [{"rationale": "what the review covered", "payload": {
  "findings": [{"text": "...", "entityIds": ["<id from the context>"]}]
}}]}
Return exactly one proposal.
