---
title: 0025. iX components load lazily through IxModule
type: adr
status: superseded
date: 2026-11-28
tags: [frontend, ix, bundle]
related: [0036-material-design-system.md, 0014-siemens-ix-design-system.md, ../../DESIGN.md]
---

# 0025. iX components load lazily through IxModule

> **Superseded by [ADR 0036](0036-material-design-system.md).** iX is gone; Angular Material is tree-shaken per module import and needs no lazy loader.

## Context
ADR 0014 imported iX from `@siemens/ix-angular/standalone`. That entry point is
one module that pulls in the web component code of every component the app
names, so the initial bundle grew with each migrated page (1.42 MB raw, with
one 728 kB chunk almost entirely iX; issue #45) and was approaching the 1.5 MB
error budget, which blocked further migration (#36).

## Decision
- Components import `IxModule` from `@siemens/ix-angular` (thin Angular proxies
  only). `app.config.ts` provides `IxModule.forRoot()`, whose initialiser calls
  iX's runtime loaders (`@siemens/ix/loader`, `@siemens/ix-icons/loader`); each
  web component's code is then fetched when it is first rendered.
- `@siemens/ix-angular/standalone` is not used any more. DESIGN.md changes
  accordingly (it said standalone-only and no `IxModule.forRoot()`).
- Specs replace `IxModule` with `CUSTOM_ELEMENTS_SCHEMA` and stub
  `IntersectionObserver`, as before.

## Consequences
- The initial bundle is 848 kB raw / 175 kB transferred (from 1.42 MB / 245 kB),
  under the 1.2 MB warning budget, so migration can continue.
- The first render of a page may fetch some small iX chunks over the network.
- The proxies of all iX components are in the app (they are small); the
  implementations are not.
