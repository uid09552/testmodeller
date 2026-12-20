# Design system: Material Design (Angular Material)

The TestModeller UI uses **Material Design 3** through **Angular Material** — https://material.angular.dev/ and
https://m3.material.io/ — as its design system ([ADR 0036](docs/adr/0036-material-design-system.md), which replaces
[ADR 0014](docs/adr/0014-siemens-ix-design-system.md)). This file is binding for every change in `frontend/`.
Agents and humans read it before writing UI code.

Versions: `@angular/material` and `@angular/cdk` 21.2 (same minor as Angular), `@fontsource/material-symbols-outlined`
for icons. If the Material docs and this file disagree, the docs for the installed version win — fix this file in the
same change.

## Rules (must)

1. **Use an Angular Material component when one exists.** Do not hand-build buttons, inputs, selects, checkboxes,
   toggles, dialogs, snack bars, tabs, menus, tooltips, cards, trees, paginators, spinners or lists. See
   [Component map](#component-map). Where Material has no component, use the shared `tm-*` component listed there.
2. **Style only with tokens.** Colour, shape, elevation and type come from `--mat-sys-*` system tokens; spacing,
   sizes, borders, motion and the status roles Material lacks come from `--tm-*` in `src/styles/_tokens.scss`.
   No hex/rgb literals, no px font sizes, no new tokens in component styles (add a token to `_tokens.scss` instead,
   with a reason).
3. **Never restyle Material internals.** No `::ng-deep`, no `.mat-mdc-*` selectors. Change a component only through
   its inputs, variants and documented override mixins/tokens (`--mat-button-*`, `--mat-form-field-*`, …).
4. **Both colour schemes work.** The theme follows the system by default (`color-scheme: light dark`); the top bar's
   theme menu (`ThemeService`, `core/ui/theme.ts`) switches System, Light or Dark and remembers it, by setting
   `data-color-scheme` on `<html>`. Never toggle it by hand. Never assume a background colour; use `--mat-sys-surface*` and the matching `on-*` role.
5. **Icons are Material Symbols** via `<mat-icon>name</mat-icon>` (ligature names such as `search`, `delete`). No other
   icon sets, no inline SVG icons (the model canvas's diagram shapes are not icons and are exempt).
6. **Accessibility is not optional:** every field has a `<mat-label>` (or `aria-label`), icon-only buttons have
   `aria-label`, focus stays visible (Material's focus indicator), status is never shown by colour alone (add icon or
   text), WCAG 2.1 AA contrast, everything keyboard-operable.
7. **One primary action per view/dialog.** See [Buttons](#buttons).
8. **Align boxes with Bootstrap's grid, nothing else of Bootstrap** ([ADR 0037](docs/adr/0037-bootstrap-grid-for-layout.md)).
   Boxes side by side (steps, tiles, cards, KPIs) are a `row` of `col-*` cells; the box inside a cell fills it
   (`height: 100%`) so a row is even. No Bootstrap components, colours, type or Sass. See [Grid](#grid).
9. **Headers are one line.** A title and its subtitle share a line (the subtitle is cut with an ellipsis), a stage or
   section head holds its title, state and one-sentence intro on one line, and a status summary (readiness, counts) sits
   on the page header's line, not under it. Space is for the work below.
10. **Keep it compact** ([ADR 0043](docs/adr/0043-compact-ui-density.md)). The UI is an IDE-like tool, dense but readable: body
   text is 14 px, small text 12 px, controls 32 px, the toolbar 36 px, icons 16 px. The spacing scale is 2 / 4 / 6 / 8 / 12 px
   (`--tm-space-10` to `-50`). Gaps between elements are `--tm-space-30` (6 px) or `--tm-space-40` (8 px); padding inside
   a card or panel is `--tm-space-40`; page padding is `--tm-space-50` (12 px). Nothing above `--tm-space-60` (16 px)
   between siblings. Do not stack a gap on a margin on a padding. Never fix a size in px in a component: use the tokens.

Exception for AG Grid cells: cells render outside Angular, so action buttons in a cell are plain DOM buttons with a
`title`. The same actions must also be in the row's context menu (`tm-context-menu`), which is the accessible path.

Wording: create actions are *Add …* everywhere (Add model, Add element, Add process). A test case's polarity uses the
`information` (positive) and `neutral` (negative) pills, because *error* means a failed test; kind pills (Feature) are `neutral`.
Only a feature's `scenarioDescription` is called a scenario; the Test Cases grid column is *Location*.

Exempt from rule 2: colours the *user* picks for a node or group (stored in the model's `layout`, so they are data,
not styling), and the `light-dark()` literals that define the status roles in `_tokens.scss`.

The model canvas (SVG graph editor) and threat-model diagram are custom drawing surfaces. Their *chrome* (toolbars,
palettes, context menus, dialogs) uses Material components; the drawing itself uses system tokens
(`--mat-sys-outline*`, `--mat-sys-primary`, `--mat-sys-tertiary`, `--mat-sys-secondary-container`, …) instead of literals.
Their sizes are drawing constants in world units, because the drawing zooms ([ADR 0043](docs/adr/0043-compact-ui-density.md)):
a state is 128 x 40 with a 12 px label (15 line height), edge labels 11 px and guards 10 px, test chips 27 x 15, a
group's padding 20, the minimap 150 x 100; the threat-model diagram names are 12 px and flow labels 11 px. Keep new
drawing elements in this range and change a constant in one place, never a literal in a template.

## Setup

```bash
npm i @angular/material @angular/cdk @fontsource/material-symbols-outlined
# only when using AG Grid:
npm i ag-grid-community
```

- `angular.json` → `styles`: `node_modules/@fontsource/material-symbols-outlined/400.css`, then `src/styles.scss`.
- `src/styles/_theme.scss` applies `mat.theme(...)` (M3: azure primary, blue tertiary, `color-scheme` light + dark,
  system font stack, density -3). Change the palette there, nowhere else.
- `app.config.ts` provides `MAT_ICON_DEFAULT_OPTIONS` (`fontSet: 'material-symbols-outlined'`) and
  `MAT_FORM_FIELD_DEFAULT_OPTIONS` (`appearance: 'outline'`, `subscriptSizing: 'dynamic'`).
- Components are standalone and import the Material module they use (`MatButtonModule`, `MatIconModule`, …), never a
  catch-all. Angular Material is tree-shaken per import, so there is no lazy loader.
- Forms: Material controls work with `formControl`/`ngModel`; for signal-driven drafts bind `[value]`/`[checked]` and
  the output (`(input)`, `(selectionChange)`, `(change)`). Date fields use `<input matInput type="date">`.
- Overlays: inject `MatDialog` (dialogs), `ToastService` from `core/ui/toast` (snack bars), `ConfirmService` from
  `core/ui/confirm` (confirmation dialogs). Never build overlay DOM yourself.
- Specs: Material components render in jsdom, so specs mount the real component (no inert schema needed). Query by
  role, label or text; for a `mat-select` click the `.mat-mdc-select` trigger, then click the `mat-option`.

## Foundations

### Colour (`--mat-sys-*`)

| Role | Tokens |
| --- | --- |
| Surfaces (page → raised) | `surface` (app), `surface-container-low`, `surface-container`, `surface-container-high`, `surface-container-highest` |
| Text on a surface | `on-surface`, `on-surface-variant` (secondary text), `inverse-on-surface` |
| Primary (main action, links, selection accent) | `primary`, `on-primary`, `primary-container`, `on-primary-container` |
| Secondary / selected | `secondary-container`, `on-secondary-container` |
| Tertiary (second accent, e.g. data series) | `tertiary`, `tertiary-container` |
| Outline | `outline` (strong), `outline-variant` (dividers, card outlines) |
| Error | `error`, `on-error`, `error-container`, `on-error-container` |
| Elevation | `level1` … `level5` (box-shadow), `scrim` |
| Interaction states | `--tm-hover`, `--tm-primary-hover`, `--tm-primary-active`, `--tm-backdrop` |
| Status Material lacks | `--tm-success[-container]`, `--tm-warning[-container]`, `--tm-caution[-container]` (follow the colour scheme) |

Domain mapping (keep consistent across screens):

| Domain meaning | Token family |
| --- | --- |
| Test passed / covered | `--tm-success` |
| Test failed / threat high or critical | `--mat-sys-error` |
| Validation warning / partially covered | `--tm-warning` |
| Needs attention, not blocking | `--tm-caution` |
| AI proposal (pending approval) | `secondary-container` (the `information` pill) |
| Not run / unknown | `surface-container-highest` + `on-surface-variant` (the `neutral` pill) |

### Typography

System font stack from the theme, on a compact scale (`_theme.scss`): body 14 px (small 12 px), labels 12 to 14 px,
titles 13 to 16 px, headlines 18 to 24 px. Use the `tm-*` classes (`src/styles/_typography.scss`, on the Material type scale)
or `font: var(--mat-sys-<role>)` in SCSS; never ad-hoc `font-size`.

| Use | Class | Material role | Size / line height |
| --- | --- | --- | --- |
| Page title (the `h1` in `tm-page-header`) | `tm-h4` | title-large | 16 / 24 px, weight 500 |
| Section / panel title | `tm-h4`, `tm-h5`, `tm-h6` | title-large / medium / small | 16, 14, 13 px |
| Body, table cells, form text, buttons | `tm-body` | body-medium | 14 / 20 px |
| Long-form text (descriptions, AI rationale) | `tm-body-paragraph` | body-medium, 1.45 line height | 14 px |
| Secondary/meta text | `tm-body-sm` | body-small | 12 / 16 px (the floor, nothing is smaller) |
| Emphasis | `tm-body-sbold`, `tm-body-sm-sbold`, `tm-weight-bold` | label-large / label-medium | 14 / 12 px, weight 500 |
| Code, ids, guards/actions | `tm-code`, `tm-code-sm` | `--tm-code`, `--tm-code-sm` | 13 / 12 px |

Sizes are rem, so they follow the browser's font size. The canvas drawing has its own constants (below).

### Grid

`bootstrap-grid.min.css` is loaded globally (grid and the small flex/spacing utilities only). Pattern for a row of
boxes, e.g. the guide's stage steps:

```html
<ul class="row g-2 m-0">
  <li class="col-6 col-lg-3"><a class="tm-step">…</a></li>
</ul>
```

- Breakpoints follow the viewport (`sm` 576, `md` 768, `lg` 992, `xl` 1200, `xxl` 1400 px), but the navigation drawer
  takes 18 rem: choose columns for the width that is left.
- Gutters: `g-2` (0.5 rem) by default; never more than `g-3`.
- Equal columns: `col` alone; fixed share: `col-6 col-lg-3`; boxes of one row share a height (`height: 100%` on the box).
- Do not reuse `row`, `col*`, `container*`, `d-*`, `g-*`, `m*-*`, `p*-*` class names for anything else.

### Trees and lists

- A **tree** (hierarchy, `role="tree"`) shows the depth: a light vertical guide line (`outline-variant`) per ancestor
  level and an elbow into each row; the row's depth is the `--d` custom property. Branches have a chevron, leaves
  have an empty slot of the same width (no bullet). Rows are rounded and 32 px high; the selected row is tinted
  (`secondary-container`) with a 4 px accent bar on its left edge, the hovered row is tinted lightly. Projects are
  separated by a little space and are bold. Every kind has its own icon (folder, apps, description, fork_right, shield).
- A **flat list** of choices shows a `tm-dot` as a bullet in front of every item (`mat-nav-list` with
  `button mat-list-item`, `activated` and `aria-pressed` for the chosen one).
- A tree has a **search field** (`mat-form-field` with a search prefix and a clear button) that filters it by name and opens
  what matches; row **actions** (add, more) appear on hover and keyboard focus and stay visible where there is no hover;
  a status dot (draft, review or done, readiness for a DR row, with a label and tooltip) is always at the right end; the
  header has the title, an add button and a "more" menu (expand all, collapse all); a footer counts the items; long names are cut with an ellipsis and carry a `matTooltip`.
- Nodes that are not plain folders carry their kind as a bold prefix: `TM:` test model, `TRA:` threat risk analysis,
  `DR:` disaster recovery. The prefix is display only; never write it into a stored name.

### Spacing, shape, motion

- Spacing and sizes: `--tm-space-{10..140}` for `padding`, `margin`, `gap` (2, 4, 6, 8, 12, 16, 20, 24, 32 px, then larger
  for sizes); `--tm-size-{150..200}` for panel and dialog widths. They are rem, so they follow the user's font size.
- Icons: 16 px (`--tm-icon`), 14 px in dense chips, pills and step dots (`--tm-icon-sm`); every `mat-icon` gets
  `--tm-icon` globally (`_ui.scss`), the gap between icon and text is `--tm-space-20`. Use the token, not a px value.
- Shape: `--mat-sys-corner-{extra-small,small,medium,large}` are 2, 4, 6 and 6 px; buttons use `corner-small`. Border width:
  `--tm-border-{default,selected,emphasis}`. Shadows stay subtle (`level1`, `level2`).
- Motion: `--tm-motion-fast` (120 ms), `--tm-motion` (150 ms). Respect `prefers-reduced-motion` for anything that moves.
- Density is set once in the theme (-3) with documented override mixins (`_theme.scss`): controls, tabs, table and list
  rows 32 px, toolbar 36 px (`--topbar-height`), icon buttons 32 px. Do not hardcode heights of Material controls.
- Panels: a side panel is 260 px (`--nav-width`), collapsed 40 px; panels collapse and resize rather than stay open and
  empty; work area first, chrome second.
- Narrow windows (below 56 rem): the Explorer drawer floats over the page and starts closed, the Quick links start
  collapsed, a stacked editor keeps a canvas of at least 32 rem and scrolls. Floating controls on a canvas (minimap, AI
  button) are placed from the control height token so they never overlap; check each new one at 1440, 1000 and 640 px.
- The AI assistant opens from `tm-ai-button`, **always the last (rightmost) action of the page header or editor strip**, so it is in the same place on every view (threat model, model editor, disaster recovery guide). The chat window is `tm-chat-window` with `launcher="hidden"` and `[(open)]`; there is no floating launcher. Quick links of a phase view are open on the first page and closed on the others unless the user chose.
- Text in a diagram node is wrapped to the node and cut after two lines with an ellipsis; its full text is the tooltip. A table column that holds a title has a minimum width and the table scrolls sideways before the title is squeezed.

## Layout

| TestModeller area | Material |
| --- | --- |
| App root | `tm-shell`: `mat-toolbar` (`tm-topbar`) above `mat-sidenav-container` |
| Top bar (36 px; menu button, product name, breadcrumb, **search**, theme, user) | `mat-toolbar`; actions as `matIconButton`; the search button (and Ctrl+K) opens the search dialog; user menu as `mat-menu`. There is no section bar: the Explorer is the navigation |
| Nav drawer (**Explorer**) | `mat-sidenav` (`tm-sidenav`), the same on every page ([ADR 0039](docs/adr/0039-explorer-always-visible-and-global-search.md)): *Explore projects* and the project **tree**; the toolbar's menu button toggles it |
| Page body | the routed page inside `mat-sidenav-content`, titled by `tm-page-header` |
| Editor side & bottom panels | plain flex/grid panels with `--mat-sys-outline-variant` dividers; tabs as `mat-tab-group` |
| Breadcrumb (Project > Component > Feature > Model) | `tm-breadcrumb` (an `ol` of links with `chevron_right`; Material has no breadcrumb) |
| Empty screens | `tm-empty-state` |
| Errors / not found | `tm-empty-state` with `icon="error"` and a way back |

## Component map

| Need | Use |
| --- | --- |
| Action | `button matButton="filled|tonal|outlined|elevated"`, text button `matButton`, `matIconButton`, `matFab`/`matMiniFab`; link-like: `a matButton` |
| Toggle action (toolbar) | `mat-button-toggle-group` + `mat-button-toggle` (single or `multiple`) |
| Text / number / multiline | `mat-form-field` + `matInput` (`type="number"`, `<textarea matInput>`), `mat-label`, `mat-hint`, `mat-error` |
| Choice | `mat-select` + `mat-option`, `mat-radio-group`, `mat-checkbox`, `mat-slide-toggle`, `mat-slider` |
| Autocomplete / filter | `mat-autocomplete`, `mat-chip-set` + `mat-chip-option` |
| Dates | `<input matInput type="date">` (no date adapter needed) |
| Search (global) | `MatDialog` with a `mat-form-field` (`combobox`) over a `listbox`, `mat-chip-set` for the kind chip and the kind proposals; matched letters are underlined with `<mark>` |
| Dialog | `MatDialog` + `mat-dialog-title` / `mat-dialog-content` / `mat-dialog-actions`; confirmations via `ConfirmService` |
| Transient feedback | `ToastService.show({ message, type })` (snack bar) |
| Persistent page notice | `tm-message-bar` |
| Context / overflow menu | `mat-menu` + `mat-menu-item` (`matMenuTriggerFor`), sections with `mat-divider` |
| Right-click menu of a row (quick edits) | `tm-context-menu` with `MenuAction[]` ([ADR 0072](docs/adr/0072-context-menus-for-quick-edits.md)): *Edit* first, then choices as submenus with the current value checked (`menuitemradio`), *Copy ID*, *Duplicate*, and *Delete* last, after a divider, in the error colour and always confirmed. It opens at the pointer, or under the row from the Menu key or Shift+F10, and focus returns to the row. In `tm-entity-table` pass `[actions]`; on an AG Grid use `onCellContextMenu` with `preventDefaultOnContextMenu` |
| Hint | `matTooltip` (never the only carrier of information) |
| Lists & groups | `mat-list` / `mat-nav-list` / `mat-selection-list`, `mat-expansion-panel`, `mat-tree` |
| Cards / tiles | `mat-card` (`appearance="outlined"`) with `mat-card-header` / `mat-card-content` / `mat-card-actions` |
| KPIs | `tm-kpi` |
| Key/value details (Properties) | `<dl>` with `tm-body-sm` terms, or `mat-list` with `matListItemTitle` / `matListItemLine` |
| Status labels | `tm-pill` (status), `mat-chip-set` + `mat-chip` (removable tag, filter), `matBadge` (count) |
| Progress | `mat-spinner` (`diameter`), `mat-progress-bar`, `mat-progress-spinner` |
| Steps (guide, wizard) | `mat-stepper`; when the stages are routed pages, a **guided tour**: a Bootstrap `row` of `col` cells, each an `a.tm-tour__step` with a dot (check, dots or the number) and a short label, joined by a line, all in one line (`.tm-tour`, `_ui.scss`) |
| Editing a row (all areas) | One rule: a click or Enter on a row opens the item; the right-click menu (and the Menu key) holds the quick edits; double-click is a shortcut for *Edit*. One container per kind of area: a **drawer** for dense tables with many fields (threat model), a **dialog** for short forms (test cases, disaster recovery, new items). Closing with unsaved changes asks "Discard changes?". Every list can be filtered and sorted (`tm-entity-table`, AG Grid, or `mat-table` with `matSort` and a filter field in disaster recovery) |
| Tables | small: `mat-table` or a semantic `<table class="tm-table">`; sort `matSort`; paging `mat-paginator`; large grids: AG Grid with its built-in `themeQuartz` themed through `--mat-sys-*` |
| File upload | a `matButton` that triggers a hidden `<input type="file">`, announced by its label |
| AI assistant chat | `tm-chat-window` (shared) around a message list and a `matInput` with a send `matIconButton` |
| Saved filter views of a list | `tm-saved-views` (a `matButton` with a `mat-menu`: save, apply, update, rename, delete); the page passes what it saves and applies the emitted state (ADR 0075) |
| Empty state | `tm-empty-state` |
| Page title | `tm-page-header`: one line, the subtitle follows the title and is cut with an ellipsis |
| Pages of a view with many pages (threat model, disaster recovery) | `tm-phase-nav` ([ADR 0042](docs/adr/0042-phase-stepper-and-quick-links.md)): one raised bar with the stepper of the phases (number or check, title, "N steps", the current one underlined; each step links to the first page of its phase), an optional stand-alone item (`standalone`, e.g. Plan) and projected status and next-step content (readiness `tm-pill`, a `tonal` *Next* button); below it a **Quick links** panel (title, one-line hint, Collapse) with a `mat-card` per phase in a Bootstrap `row` (tinted head with the number or check and "N steps", a `mat-nav-list` of every page with icon, `tm-state-dot`, chevron, and a warning icon with hidden text where `attention` is set). Navigation is never locked; the collapse is remembered. Few pages (a panel or a drawer): a **tab bar**, see the next row |
| Tabs (panel, drawer, view switch) | `<nav mat-tab-nav-bar class="tm-tabs" mat-stretch-tabs="false">` with `mat-tab-link`s, each an icon, a label and optionally a `tm-pill` count (`_ui.scss`, issue #80). Tabs are as wide as their text and never stretch; the active tab has a tinted background (`secondary-container`) and a 3 px indicator, hover and keyboard focus are their own states, the bar is separated from the content by a border and a `surface-container-low` background. Warnings and errors are a compact badge with an icon and a number (`Validation ⚠ 2`), never colour alone; give the link an `aria-label` that says what the number is. Too many tabs for the width paginate with Material's arrows, never wrap or clip |
| Status circle | `tm-state-dot`: green and solid = done, yellow and half dark = started, hollow = open; also a hidden word for screen readers |
| Divider | `mat-divider` |

Shared components (`src/shared/components`, import from `shared/components/index`): `tm-pill`, `tm-kpi`,
`tm-empty-state`, `tm-message-bar`, `tm-page-header`, `tm-chat-window`, `tm-proposal-pill`, `tm-state-dot`, `tm-phase-nav`,
`tm-context-menu`, `tm-saved-views`.

### Buttons

`matButton` appearances: `filled` (the primary action), `tonal`, `outlined`, `elevated`, and plain text (no value).

- One `filled` per view or dialog (e.g. *Generate*, *Save*, *Accept*).
- Alternatives (`Cancel`, `Reject`) are `outlined` or text; low-emphasis and toolbar actions are text or `matIconButton`.
- A delete that can be undone is **not confirmed**: it runs at once and shows a toast with *Undo* (`ToastService.show({ …, action: { label: 'Undo', run } })`, ADR 0074). Today that is deleting test cases; a delete is only done this way when the server keeps a copy that restores it with its ids.
- Destructive actions that cannot be undone are confirmed with `ConfirmService.danger(...)`; their trigger is a text or `outlined` button, and
  the confirming button in the dialog is drawn in the error colour. The first focus is on *Cancel*, so Enter never deletes.
- Dialog footer (`mat-dialog-actions align="end"`): secondary left, primary right.
- Long-running actions show a `mat-spinner` (`diameter="16"`) inside the button and set `disabled` plus `aria-busy`.

### AI proposals (AGENTS.md rule 8)

Proposals are visibly *not yet accepted data*: `mat-card appearance="outlined"` with a `tm-pill` "Proposal"
(`information` variant), rationale in `tm-body-paragraph`, and explicit **Accept** (`filled`) / **Reject** (`outlined`)
buttons. Never style a proposal like accepted content.

## Content

- Sentence case for labels, buttons and titles ("Generate test cases").
- Buttons are verbs. Use the domain terms from `01-glossary.md` (Project > Component > Feature > Model; "Scenario" only
  for `scenarioDescription`).
- Error messages say what happened and what to do next.

## Review checklist

A frontend change is not done unless:

- [ ] Angular Material components used wherever the component map has an entry
- [ ] No hex/rgb/px-font literals, `::ng-deep` or `.mat-mdc-*` selectors in changed styles; only `--mat-sys-*` / `--tm-*`
- [ ] Compact but readable: text 14 px (12 px for meta, never smaller), controls 32 px, icons 16 px, spacing from the 2 / 4 / 6 / 8 / 12 px scale, nothing clipped
- [ ] Looks right in light **and** dark
- [ ] Keyboard-operable, labelled, visible focus, status not colour-only
- [ ] At most one filled button per view/dialog
- [ ] Boxes side by side are a Bootstrap `row` of `col-*` cells of equal height; gaps and padding follow rule 9
- [ ] Screenshots in `docs/screenshots/` refreshed if a screen changed
