# Accessibility audit

Two layers: automated checks in the specs, and a manual pass with a screen reader. The automated layer runs on every
`ng test`; the manual pass is done by a person and cannot be replaced by it.

## Automated (axe)

`axeViolations(fixture.nativeElement)` from `frontend/src/testing/axe.ts` runs [axe-core](https://github.com/dequelabs/axe-core)
in `ng test`. Colour contrast and landmark rules are off in jsdom (no layout), so they belong to the manual pass. Add the
check to the spec of every new page or shared component.

Covered: `tm-kpi`, `tm-message-bar`, `tm-phase-nav`, `tm-saved-views`, the Explorer tree, the threat model entity table,
the attack surface tab, the disaster recovery item tables and evidence dialog, the CI connection dialog, the model canvas, the threat diagram, the
notifications centre, the audit and trends pages, and the AG Grid tables: threats (rows shown, rows grouped) and test
cases (rows shown, rows ticked, rows grouped).

What the AG Grid runs found and fixed (#175): the selection column and the test case actions column had empty headers
(now *Select* and *Actions*), and a group header row had no cell, so a screen reader met an empty row (the full-width
group row is now one `gridcell` holding the expand button with the group's name and count).

## Manual pass

Use NVDA with Firefox or Chrome on Windows, or VoiceOver with Safari on macOS. Keyboard only (no mouse), at 100 % and
200 % zoom, in the light and the dark scheme (top bar, theme menu). Seed a project with a model, a few test cases in two
features, a threat model with grouped threats, and a disaster recovery plan.

### Checklist

| # | Area | Steps | Expected |
| --- | --- | --- | --- |
| 1 | Skip link and landmarks | Load any page, press Tab once; list landmarks (NVDA `D`, VoiceOver rotor) | A skip link to the main content comes first (known gap: the shell has none yet, file it with the run); banner, navigation and main are announced |
| 2 | Page title | Move between pages | The browser title and the `h1` name the page |
| 3 | Explorer tree | Tab into the tree; arrow keys, Home/End, F2, Delete, the Menu key | Level, position ("2 of 5"), expanded state and kind prefix (`TM:`, `TRA:`, `DR:`) are read; rename, delete and the menu work and focus returns to the row |
| 4 | Model canvas | Tab to the canvas; move between nodes, edges and groups; open the context menu by keyboard | Every element is reachable and named, state is not colour only, the menu opens and closes with focus back on the element |
| 5 | Threat diagram | Same as 4, plus the flow menu | Same as 4 |
| 6 | Threats grid | Tab into the grid; arrow keys; Enter or F2 on a row; Enter on a column header; group by status and expand a group with Enter | Column headers and the sort state ("ascending") are read; the row opens; a group row reads its name and count and its expanded state |
| 7 | Test Cases grid: open | Same as 6 on the Test Cases page | Same as 6; the *Select* and *Actions* columns are named |
| 8 | Test Cases grid: selection | Tick two rows with Space on their checkbox cell; Tab to the *N selected* button and press Enter; walk the menu with arrow keys, open *Status* and pick a value | The tick is read as "checked"/"selected"; the button reads "Actions for 2 selected test cases"; the menu heading reads the count; the result is announced in the toast (snack bar, polite live region) |
| 9 | Test Cases grid: tags, move, delete | From the selection menu: *Add tag…*, *Move to feature*, *Delete 2*, then *Undo* in the toast | The tag dialog traps focus and returns it; the move asks once; the delete toast is read and its *Undo* is reachable by keyboard before it closes |
| 10 | Right-click menus | On any table row press the Menu key or Shift+F10 | The row menu opens under the row, *Edit* first, *Delete* last; Escape closes it and focus returns to the row |
| 11 | Dialogs and drawers | Open a dialog and a drawer (threat editor), Tab through, press Escape | Focus moves in, is trapped, and returns to the trigger; "Discard changes?" is asked when something was edited |
| 12 | Forms and errors | Submit a form with a missing required field | The error is read with its field, in text, not only in colour |
| 13 | Tabs and phase navigation | Move through `mat-tab-nav-bar` tabs and the disaster recovery stepper | The current tab or step is announced; a warning count reads with its meaning ("2 warnings") |
| 14 | Notifications | Open the bell, move through the items | The unread count is read; items link to their target |
| 15 | Contrast | Check text, icons, focus rings and boundaries with a contrast tool in both schemes | 4.5:1 for text, 3:1 for icons, boundaries and the focus indicator |
| 16 | Reflow and motion | 400 % zoom (or a 320 px wide window); turn on reduced motion | No horizontal page scroll outside the grids and canvas; nothing animates |

### Reporting

File each finding as a GitHub issue labelled `accessibility`, with: checklist number, page, screen reader and version,
browser and version, scheme, the steps, what was read or happened, and what was expected. One issue per finding; link
them here under the run.

## Status of the manual pass

Not done yet. It needs NVDA or VoiceOver on a person's machine, which the agent sessions that built the automated checks do
not have. When it is done, add a line per run below (date, who, screen reader and browser, the issues filed).

| Date | Who | Screen reader and browser | Issues |
| --- | --- | --- | --- |
| – | – | – | – |
