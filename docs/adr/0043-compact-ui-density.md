# 43. Compact UI density

Date: 2026-11-30

## Status

Accepted. Changes the spacing, type and density values of [ADR 0036](0036-material-design-system.md); the design system
(Material Design, Angular Material) stays.

## Context

The UI used Material's default sizes: 14 px body, 40 px controls, 56 px top bar, 24 px icons, 8 px and larger gaps.
The model canvas, the side panels and the lists had too little room (issue #76). The tool is used like an IDE, all day.

## Decision

Make the whole app compact once, in the tokens, so no screen needs its own fix:

- **Type:** the Material type roles are replaced in `_theme.scss`: body 14 px (small 12 px), labels 12 to 14 px, titles
  up to 16 px. `mat.theme` density is -3.
- **Spacing:** `--tm-space-10` to `-50` are 2, 4, 6, 8 and 12 px; larger steps are for sizes.
- **Controls:** buttons, tabs, table and list rows, form fields and icon buttons are 32 px, the top bar 36 px, the
  navigation 260 px (collapsed 40 px). Documented Material override mixins only.
- **Icons:** 16 px (`--tm-icon`), 14 px where dense (`--tm-icon-sm`); a global rule gives every `mat-icon` the size.
- **Shape and motion:** corners 2 to 6 px, buttons 4 px; transitions 120 and 150 ms.
- **Drawing surfaces and panels:** the model canvas states are 128 x 40 (labels 12 px, line height 15, edge labels 11 px,
  test chips 27 x 15), groups, notes and the minimap are smaller, the threat-model diagram labels are 12 and 11 px, the
  editor's side panel starts at 240 px and the bottom panel at 150 px, dialogs are 26 rem (large 38 rem), the chat window
  340 x 460. Saved layouts keep their sizes; only new states use the new defaults.

## Consequences

- Text is close to the usual web default (14 px), the space around it is smaller; users can raise the browser font size, because everything is in rem.
  The floor is 12 px; nothing is smaller. (A first version used 12 px body text and 11 px small text; that was too small to read.)
- Components must use the tokens; a px value in a component is a defect. The canvas drawing constants are the only
  fixed sizes, because the drawing zooms.
