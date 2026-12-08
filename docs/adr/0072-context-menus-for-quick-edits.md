---
title: Context menus for quick edits
type: adr
status: accepted
date: 2026-12-08
tags: [ui, ux, accessibility]
related: [0036-material-design-system.md, ../../DESIGN.md]
---

# ADR 0072: Context menus for quick edits

## Context

Changing a threat's priority, a control's status or deleting a row needed the editor: open the drawer, change one field,
save. The tables had no right-click menu, while the Explorer tree, the model canvas, the threat diagram and the model's
test case panel each had their own, built differently and not all reachable from the keyboard. Deleting a test case on
the Test Cases page was not confirmed.

## Decision

- One shared component, `tm-context-menu` (`shared/components/context-menu`), takes a list of `MenuAction`s: label, icon,
  `run`, `disabled`, `danger`, `checked` (a choice in a submenu) and `children`. It is a Material menu anchored at the
  pointer, or under the focused element when opened with the Menu key or Shift+F10. Focus returns to the row before the
  action runs, so a dialog it opens returns focus there too.
- Order in every menu: *Edit* (the same as Enter or double-click), choices as submenus with the current value checked,
  *Copy ID*, *Duplicate*, then *Delete* after a divider. Delete is always confirmed, and the confirmation focuses Cancel.
- Quick edits use the same API calls as the editor (full replace with the item's version), so validation, conflicts and
  tenant checks are unchanged. An edit that needs more input than one choice (accepting a risk) opens the editor instead.
- `tm-entity-table` takes the actions of a view as `[actions]`; the AG Grid tables emit a row menu event from
  `onCellContextMenu`.

## Consequences

The four older menus (Explorer, canvas, threat diagram, test case panel) still use their own code. Moving them onto
`tm-context-menu` is a follow-up. Building `flowInput` for the quick edits showed it dropped a flow's port, version,
custom protocol text and target service, so a diagram reconnect or reverse erased them; it now keeps them.
