---
title: 0037. Bootstrap's grid aligns boxes on a page
type: adr
status: accepted
date: 2026-11-29
tags: [ui, frontend, layout]
related: [../../DESIGN.md, 0036-material-design-system.md]
---

# 0037. Bootstrap's grid aligns boxes on a page

## Context

ADR 0036 made Angular Material the design system. Material has components but no layout grid: rows of boxes
(stage steps, tiles, KPI cards) were laid out with ad-hoc `flex` and `grid` rules in each component, and they
did not line up. The disaster recovery guide's stage steps wrapped into rows of different widths, with items
of unequal size and a horizontal scrollbar.

## Decision

- Add **Bootstrap 5.3 grid only** (`bootstrap/dist/css/bootstrap-grid.min.css`, loaded in `angular.json`
  before `styles.scss`). It brings `container`, `row`, `col-*`, gutters (`g-*`), and the small display, flex,
  spacing and gap utilities that ship with the grid file.
- Use it to **align boxes**: a set of cards, tiles or steps is a `row` of `col-*` cells with the same height
  (`height: 100%` on the box inside). Responsive widths use the breakpoints `col-6 col-lg-3`.
- Bootstrap supplies layout only. Components, colour, type, shape and icons stay Material (ADR 0036): no
  Bootstrap buttons, forms, cards, nav or its Sass, and no Bootstrap colours.
- Gutters come from `g-*`; tune them with `--bs-gutter-x` / `--bs-gutter-y` set from `--tm-space-*` tokens.

## Consequences

- One way to line boxes up, with the breakpoints designers and developers already know.
- A new dependency (`bootstrap`, CSS only, about 10 KB gzipped) and class names (`row`, `col`, `container`,
  `d-*`, `g-*`, `m*-`, `p*-`) that component styles must not reuse for anything else.
- Bootstrap breakpoints follow the viewport, not the width left beside the navigation drawer; pick the
  columns for the content area (drawer 18 rem wide), not for the screen.
