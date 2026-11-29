---
applyTo: "{backend/crates/**/dr*.rs,backend/crates/storage/migrations/*dr*,frontend/src/features/disaster-recovery/**}"
---

Disaster recovery code: read `docs/disaster-recovery/guide-implementation.md` and `standards-reference.md` first. A project is the IT service; items are queried by project id; every body id is checked with `require_tenant` and has a cross-tenant test; plans reference secrets and never contain them; no plan content in logs; words are *disruption* and *element*. UI follows `DESIGN.md`.
