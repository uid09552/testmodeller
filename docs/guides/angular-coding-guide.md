---
title: Angular coding guide
type: guide
status: active
tags: [angular, frontend, conventions]
related: [testing-guide.md, workflow.md]
---

# Angular coding guide

- Latest stable Angular, TypeScript `strict` on.
- Standalone components only; `ChangeDetectionStrategy.OnPush`.
- State with signals; RxJS only for streams (HTTP, events). Avoid manual subscriptions; use `toSignal`/`async`.
- `inject()` over constructor injection.
- Folders: `core/`, `shared/`, `features/<name>/{pages,components,services,state}`.
- Feature routes lazy-loaded.
- Typed API services in `core/api`; no `any`. Services use the shared `ApiClient` (`core/api/api-client.ts`) for
  base URL, JSON, `If-Match`, paging and `ApiError` mapping; never inject `HttpClient` or repeat `/api/v1` in a
  service ([ADR 0035](../adr/0035-shared-api-client-and-generated-types.md)).
- Wire types come from the contract: `npm run gen:api` regenerates `core/api/generated/*.ts` from
  `docs/specification/openapi*.yaml` (commit the result; `npm run gen:api:check` fails when it is stale). Alias
  generated schemas (`Schemas['Project']`) instead of re-typing them; keep a hand-written type only for a
  deliberate view-model and list it in `core/api/contract-guard.ts`. Never edit generated files.
- Templates: new control flow (`@if`, `@for`), no logic-heavy expressions.
- Styling: Siemens iX per [DESIGN.md](../../DESIGN.md) — iX components, `--si-sys-*` tokens, iX typography classes; no hex/px literals, no inline styles. The legacy `--clr-*` tokens and `_ui.scss` primitives below are being phased out.
- Accessibility: semantic HTML, labels, focus management, keyboard support.
- Tests: Vitest (`ng test`, jsdom); test components via harnesses; mock API at service level.
- Lint: ESLint with `@angular-eslint`; Prettier for formatting.

## Bundle budgets

The initial bundle budget is 1.2 MB (warning) / 1.5 MB (error), raised from
500 kB / 1 MB when Siemens iX was adopted (ADR 0014). Since ADR 0025 the iX web
components are loaded lazily at run time (`IxModule.forRoot()` registers them),
so using more iX components no longer grows the initial bundle (848 kB raw after
the change, down from 1.42 MB). Import icons by name from
`@siemens/ix-icons/icons` so only the icons used are bundled, and never import
from `@siemens/ix-angular/standalone`, which bundles what it names eagerly.

## Component style budgets

`angular.json` sets `anyComponentStyle` to warn at 8 kB and fail at 14 kB
(raised from 4/8 on 2026-10-04).

Before raising it, the shared parts were extracted into `src/styles/_ui.scss`,
which is emitted once globally instead of being inlined per component:

- page/layout primitives, buttons, cards, tables, forms, stat tiles
- context menus and modal dialogs (the canvas and the explorer had near-identical copies)
- colour swatches, shape pickers, badges, category/polarity pills

**Do not put plain CSS rules in a partial that components `@use`.** `@use`
inlines them into every consumer, so a 7 kB partial used by eight components
costs 56 kB and trips the budget in eight places at once. `styles/_page.scss`
therefore contains only a mixin; shared classes belong in `styles/_ui.scss`,
which only the global `styles.scss` pulls in.

The model canvas is split by concern: the toolbar, quick bar, selection bar, context menu, group layer
and state layer are child components (`components/canvas/canvas-*.ts`) with their own styles; zoom/pan
and mouse gestures are plain classes (`canvas-viewport.ts`, `canvas-pointer.ts`). `canvas.scss` keeps only
what the canvas itself draws.

What remains over 8 kB is genuinely component-specific: the model canvas is an
SVG diagram editor with a toolbar, a shape palette, four node shapes, edge
routing, endpoint handles and connector dots. If a component approaches 14 kB,
extract shared rules or split the component — do not raise the budget again
without checking for duplication first.
