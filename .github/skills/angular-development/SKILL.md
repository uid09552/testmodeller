---
name: angular-development
description: Angular UI development for TestModeller. Use when adding or changing code in frontend/, components, state, routing, model editor or test case views.
---

# Angular development

1. Read `DESIGN.md`, `docs/guides/angular-coding-guide.md` and `docs/specification/06-ui.md`.
2. Structure: `src/app/{core,shared,features/<feature>}`; lazy-loaded feature routes.
3. Standalone components, `OnPush`, signals for state, `inject()` for DI.
4. API access only via typed services in `core/api`.
5. Model editor is a graph/state-machine canvas; keep editor logic in a separate service from rendering.
6. UI uses Material Design per `DESIGN.md`: import the specific `Mat*Module` from `@angular/material/*`, style with `--mat-sys-*` / `--tm-*` tokens and `tm-*` type classes, icons via `<mat-icon>` (Material Symbols), overlays via `MatDialog`/`ConfirmService`/`ToastService`. Check light and dark.
7. Verify: `ng lint && ng test --watch=false && ng build`.
