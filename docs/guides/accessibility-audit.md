# Accessibility audit

Two layers: automated checks in the specs, and a manual pass with a screen reader.

## Automated (axe)

`axeViolations(fixture.nativeElement)` from `frontend/src/testing/axe.ts` runs [axe-core](https://github.com/dequelabs/axe-core)
in `ng test`. Colour contrast and landmark rules are off in jsdom. Add the check to the spec of every new page or shared
component. Covered: `tm-kpi`, `tm-message-bar`, `tm-phase-nav`, the Explorer tree, the threat model entity table, the
disaster recovery item tables, the model canvas, the threat diagram and the AG Grid tables (threats and test cases). The axe run found an empty header on the
selection column and on the test case actions column; both now have a name (*Select*, *Actions*).

## Manual pass

Do it with NVDA (Windows, Firefox or Chrome) or VoiceOver (macOS, Safari), keyboard only, light and dark scheme:

| Area | Check |
| --- | --- |
| Explorer tree | Arrow keys move and expand; the level, position and state are read; F2, Delete and the Menu key work |
| Model canvas | Every node, edge and group is reachable and named; the context menu opens by keyboard; status is not colour only |
| Threat diagram | Same, and the flow menu |
| Tables | Row open with Enter or F2, selection menu on a ticked row and from the *N selected* button (Test Cases), sort state is read |
| Dialogs and drawers | Focus moves in, is trapped, and returns to the trigger |
| Contrast | 4.5:1 text, 3:1 icons and boundaries in both schemes |

File each finding as an issue labelled `accessibility`, with the screen reader, browser and the steps.

## Status of the manual pass

Not done yet. It needs NVDA or VoiceOver on a person's machine, which the agent sessions that built the automated checks do not
have. Run it with the table above and file what you find as issues labelled `accessibility`; record the date, screen reader and
browser here when it is done.
