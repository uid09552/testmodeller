# 45. MCP tools for the threat risk analysis and disaster recovery

Date: 2026-12-02

## Status

Accepted. Extends [ADR 0015](0015-api-keys-and-mcp.md); the approval rules of [ADR 0029](0029-mcp-approval-and-tokens.md) are unchanged.

## Context

The MCP endpoint offered tools for models, test cases, coverage and one read of the threat model. The threat risk analysis
(TRA) and the disaster recovery plan (DR) could only be worked in the UI, so an AI client could not help build or review them.

## Decision

- 16 tools, each an aggregate of REST routes run as the key's tenant and role (no REST change): `tm_tra_create`,
  `tm_tra_summary`, `tm_tra_list`, `tm_tra_save_item`, `tm_tra_delete_item`, `tm_tra_suggest_threats`,
  `tm_tra_set_threat_status` and `tm_dr_list_plans`, `tm_dr_create_plan`, `tm_dr_get_plan`, `tm_dr_update_plan`,
  `tm_dr_list_items`, `tm_dr_save_item`, `tm_dr_delete_item`, `tm_dr_analyse`, `tm_dr_get_handbook`.
- Saving an item with an `itemId` changes only the given fields: the tool reads the item, puts the fields over it and replaces
  it with the current version, so a stale view fails with 412 like the UI.
- **Left out on purpose:** approving a plan version, declaring, moving and closing recovery runs, deleting a plan or a threat
  model, and the AI drafting endpoints. Approvals and real incidents are decisions of people, and the client is already the AI.
  Adding them later needs the confirmation the `tm_decide_proposal` tool uses.
- The MCP crate's `Method` gets `PATCH` and `DELETE`; the API crate maps them to the in-process router like the others.
- Only named collections and kinds are reachable; ids are UUIDs before they enter a path; the tenant guard of the router
  covers the project id of every call. A project without a plan or a threat model answers 404.

## Consequences

- An Editor key can change and delete plan and threat model items. Keys are per user and can be revoked; the audit trail
  records the changes like any other write.
- Tool results of listings are concise by default to stay within clients' output limits.
