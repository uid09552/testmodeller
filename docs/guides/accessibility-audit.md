# Accessibility audit

Two layers: automated checks in the specs, and a manual pass with a screen reader.

## Automated (axe)

`axeViolations(fixture.nativeElement)` from `frontend/src/testing/axe.ts` runs [axe-core](https://github.com/dequelabs/axe-core)
in `ng test`. Colour contrast and landmark rules are off in jsdom. Add the check to the spec of every new page or shared
component. Covered: `tm-kpi`, `tm-message-bar`, `tm-phase-nav`, the Explorer tree, the threat model entity table and the
disaster recovery item tables. Not yet: the model canvas, the threat diagram, the AG Grid tables.

## Manual pass

Do it with NVDA (Windows, Firefox or Chrome) or VoiceOver (macOS, Safari), keyboard only, light and dark scheme:

| Area | Check |
| --- | --- |
| Explorer tree | Arrow keys move and expand; the level, position and state are read; F2, Delete and the Menu key work |
| Model canvas | Every node, edge and group is reachable and named; the context menu opens by keyboard; status is not colour only |
| Threat diagram | Same, and the flow menu |
| Tables | Row open with Enter or F2, selection menu on a ticked row, sort state is read |
| Dialogs and drawers | Focus moves in, is trapped, and returns to the trigger |
| Contrast | 4.5:1 text, 3:1 icons and boundaries in both schemes |

File each finding as an issue labelled `accessibility`, with the screen reader, browser and the steps.
