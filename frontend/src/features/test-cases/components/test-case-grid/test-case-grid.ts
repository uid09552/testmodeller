import {
  ChangeDetectionStrategy, Component, ElementRef, OnDestroy, ViewEncapsulation, effect, input, output, viewChild,
} from '@angular/core';
import type {
  ColDef, GridApi, ICellRendererParams, Theme,
} from 'ag-grid-community';
import { resultLabel, safeExternalUrl } from '../../../models/state/model-editor.store';
import { GridLine, SortKey, SortState, TestRow } from '../../state/test-case-view';


/** Builds `<tag>` with text and properties, without ever parsing markup. */
function el<K extends keyof HTMLElementTagNameMap>(
  tag: K, text?: string, props?: Record<string, unknown>,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (props) Object.assign(node, props);
  return node;
}

/** A Material Symbols glyph (the grid's cells are plain DOM, so no `<mat-icon>`). */
function glyph(name: string): HTMLElement {
  const i = el('span', name, { className: 'material-symbols-outlined tcg-icon' });
  i.setAttribute('aria-hidden', 'true');
  return i;
}

/** A status label: text always, plus an icon when given, so colour is never the only signal. */
function pill(text: string, variant: string, title?: string, icon?: string): HTMLElement {
  const p = el('span', undefined, { className: `tcg-pill tcg-pill--${variant} tm-body-sm` });
  if (icon) p.append(glyph(icon));
  p.append(el('span', text));
  if (title) p.title = title;
  return p;
}

/** The grid theme: Quartz, coloured by the Material system tokens so both colour schemes work. */
function gridTheme(ag: typeof import('ag-grid-community')): Theme {
  return ag.themeQuartz.withParams({
    backgroundColor: 'var(--mat-sys-surface-container-low)',
    foregroundColor: 'var(--mat-sys-on-surface)',
    accentColor: 'var(--mat-sys-primary)',
    borderColor: 'var(--mat-sys-outline-variant)',
    headerBackgroundColor: 'var(--mat-sys-surface-container)',
    headerTextColor: 'var(--mat-sys-on-surface)',
    oddRowBackgroundColor: 'var(--mat-sys-surface-container-low)',
    rowHoverColor: 'var(--tm-hover)',
    selectedRowBackgroundColor: 'var(--mat-sys-secondary-container)',
    fontFamily: 'inherit',
    browserColorScheme: 'inherit',
  });
}

/** The test case table (ADR 0025 follow-up): AG Grid with a Material-token theme, loaded on first view. */
@Component({
  selector: 'tm-test-case-grid',
  template: `<div #host class="grid" role="region" aria-label="Test cases"></div>`,
  // None: the cells are built by AG Grid outside Angular's view, so scoped styles would not reach them.
  encapsulation: ViewEncapsulation.None,
  styles: `
    tm-test-case-grid { display: block; }
    tm-test-case-grid .grid { height: max(24rem, 60vh); width: 100%; }
    .tcg-icon { font-size: 1.25em; vertical-align: middle; }
    .tcg-pill {
      display: inline-flex; align-items: center; gap: var(--tm-space-10);
      padding: 0 var(--tm-space-30);
      border-radius: var(--mat-sys-corner-full);
      border: var(--tm-border-default) solid var(--mat-sys-outline-variant);
      background: var(--mat-sys-surface-container);
      color: var(--mat-sys-on-surface);
    }
    .tcg-pill--success { background: var(--tm-success-container); color: var(--tm-success); border-color: var(--tm-success); }
    .tcg-pill--warning { background: var(--tm-warning-container); color: var(--tm-warning); border-color: var(--tm-warning); }
    .tcg-pill--danger { background: var(--mat-sys-error-container); color: var(--mat-sys-on-error-container); border-color: var(--mat-sys-error); }
    .tcg-btn {
      display: inline-flex; align-items: center; justify-content: center;
      padding: var(--tm-space-20); border: 0; border-radius: var(--mat-sys-corner-full);
      background: transparent; color: var(--mat-sys-on-surface-variant); cursor: pointer;
    }
    .tcg-btn:hover { background: var(--tm-hover); }
    .tcg-btn:focus-visible { outline: 2px solid var(--mat-sys-primary); }
    .tcg-btn--danger { color: var(--mat-sys-error); }
    .tcg-group { display: inline-flex; align-items: center; gap: var(--tm-space-40); }
    .tcg-group__toggle {
      display: inline-flex; align-items: center; gap: var(--tm-space-20);
      border: 0; background: transparent; color: var(--mat-sys-on-surface); cursor: pointer;
      padding: var(--tm-space-20) var(--tm-space-30); border-radius: var(--mat-sys-corner-small);
      font: inherit;
    }
    .tcg-group__toggle:hover { background: var(--tm-hover); }
    .tcg-group__toggle:focus-visible { outline: 2px solid var(--mat-sys-primary); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TestCaseGridComponent implements OnDestroy {
  /** Group headers and rows, in display order. */
  readonly lines = input.required<GridLine[]>();
  readonly sort = input.required<SortState>();
  /** Why a row is stale, as one sentence; empty when it is not. */
  readonly staleText = input.required<(row: TestRow) => string>();
  readonly summaryOf = input.required<(row: TestRow) => string>();

  readonly sortChange = output<SortKey>();
  readonly toggleGroup = output<string>();
  readonly edit = output<TestRow>();
  readonly remove = output<TestRow>();
  readonly showPath = output<TestRow>();

  private readonly host = viewChild.required<ElementRef<HTMLElement>>('host');
  private api: GridApi<GridLine> | null = null;
  private destroyed = false;

  constructor() {
    effect(() => {
      const lines = this.lines();
      this.api?.setGridOption('rowData', lines);
    });
    effect(() => {
      const s = this.sort();
      const api = this.api;
      if (!api) return;
      const current = api.getColumnState().find(c => c.sort);
      if (current?.colId === s.key && current.sort === s.dir) return;
      api.applyColumnState({ state: [{ colId: s.key, sort: s.dir }], defaultState: { sort: null } });
    });
    void this.start();
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.api?.destroy();
    this.api = null;
  }

  private async start(): Promise<void> {
    const ag = await import('ag-grid-community');
    ag.ModuleRegistry.registerModules([ag.AllCommunityModule]);
    const theme: Theme = gridTheme(ag);
    if (this.destroyed) return;
    this.api = ag.createGrid<GridLine>(this.host().nativeElement, {
      theme,
      rowData: this.lines(),
      columnDefs: this.columns(),
      getRowId: p => p.data.id,
      rowHeight: 64,
      suppressCellFocus: false,
      suppressMovableColumns: true,
      isFullWidthRow: p => p.rowNode.data?.kind === 'group',
      fullWidthCellRenderer: (p: ICellRendererParams<GridLine>) => this.groupRow(p),
      // The page sorts (it keeps groups together); the grid only reports header clicks.
      onSortChanged: e => {
        const col = e.api.getColumnState().find(c => c.sort);
        const key = col?.colId as SortKey | undefined;
        if (!key) return;
        const s = this.sort();
        if (s.key !== key || s.dir !== col?.sort) this.sortChange.emit(key);
      },
      onRowDoubleClicked: e => {
        if (e.data?.kind === 'row') this.edit.emit(e.data.row);
      },
      initialState: { sort: { sortModel: [{ colId: this.sort().key, sort: this.sort().dir }] } },
    });
  }

  private rowOf(p: ICellRendererParams<GridLine>): TestRow | null {
    return p.data?.kind === 'row' ? p.data.row : null;
  }

  private columns(): ColDef<GridLine>[] {
    const base: ColDef<GridLine> = { sortable: true, comparator: () => 0, suppressHeaderMenuButton: true };
    const text = (id: SortKey, headerName: string, width: number, get: (r: TestRow) => string): ColDef<GridLine> => ({
      ...base, colId: id, headerName, width,
      valueGetter: p => (p.data?.kind === 'row' ? get(p.data.row) : ''),
    });
    return [
      {
        ...text('ref', 'ID', 150, r => r.ref),
        cellRenderer: (p: ICellRendererParams<GridLine>) => el('code', String(p.value ?? '')),
      },
      text('component', 'Component', 140, r => r.componentName),
      text('feature', 'Scenario', 140, r => r.featureName),
      {
        ...text('model', 'Model', 170, r => r.modelName),
        cellRenderer: (p: ICellRendererParams<GridLine>) => {
          const row = this.rowOf(p);
          const box = el('div');
          if (!row) return box;
          box.append(el('div', row.modelName), el('div', row.stateLabel, { className: 'tm-body-sm' }));
          return box;
        },
      },
      {
        ...text('name', 'Test case', 0, r => r.test.name),
        flex: 1, minWidth: 260,
        cellRenderer: (p: ICellRendererParams<GridLine>) => this.nameCell(p),
      },
      {
        ...text('category', 'Category', 120, r => r.test.category),
        cellRenderer: (p: ICellRendererParams<GridLine>) => pill(String(p.value), 'neutral'),
      },
      {
        ...text('polarity', 'Type', 110, r => r.test.polarity),
        cellRenderer: (p: ICellRendererParams<GridLine>) =>
          p.value === 'positive'
            ? pill('Positive', 'success', undefined, 'add_circle')
            : pill('Negative', 'danger', undefined, 'do_not_disturb_on'),
      },
      {
        colId: 'links', headerName: 'Links', width: 150, sortable: false,
        cellRenderer: (p: ICellRendererParams<GridLine>) => this.linksCell(p),
      },
      {
        colId: 'actions', headerName: '', width: 130, sortable: false, pinned: 'right',
        headerComponentParams: { ariaLabel: 'Actions' },
        cellRenderer: (p: ICellRendererParams<GridLine>) => this.actionsCell(p),
      },
    ];
  }

  private nameCell(p: ICellRendererParams<GridLine>): HTMLElement {
    const box = el('div');
    const row = this.rowOf(p);
    if (!row) return box;
    const head = el('div', row.test.name, { className: 'tm-body-sbold' });
    const stale = this.staleText()(row);
    if (stale) head.append(' ', pill('Stale', 'warning', stale, 'warning'));
    if (row.test.lastResult) {
      const r = row.test.lastResult;
      const variant = r.status === 'passed' ? 'success' : r.status === 'skipped' ? 'neutral' : 'danger';
      const icon = r.status === 'passed' ? 'check_circle' : r.status === 'skipped' ? 'remove_circle' : 'error';
      head.append(' ', pill(resultLabel(r.status), variant, r.message ?? 'Latest result', icon));
    }
    box.append(head, el('div', this.summaryOf()(row), { className: 'tm-body-sm' }));
    return box;
  }

  private linksCell(p: ICellRendererParams<GridLine>): HTMLElement {
    const box = el('div');
    const row = this.rowOf(p);
    if (!row) return box;
    const link = (href: string | null, label: string): void => {
      if (!href) return;
      box.append(el('a', label, { href, target: '_blank', rel: 'noopener noreferrer' }), ' ');
    };
    link(safeExternalUrl(row.test.implementationUrl), 'Implementation');
    link(safeExternalUrl(row.test.backlogUrl), 'Backlog');
    if (!box.hasChildNodes()) box.textContent = 'None';
    return box;
  }

  private actionsCell(p: ICellRendererParams<GridLine>): HTMLElement {
    const box = el('div', undefined, { className: 'tcg-group' });
    const row = this.rowOf(p);
    if (!row) return box;
    const button = (icon: string, label: string, run: () => void, danger = false): void => {
      const b = el('button', undefined, { type: 'button', className: danger ? 'tcg-btn tcg-btn--danger' : 'tcg-btn', title: label });
      b.setAttribute('aria-label', label);
      b.append(glyph(icon));
      b.addEventListener('click', e => { e.stopPropagation(); run(); });
      box.append(b);
    };
    button('route', 'Show path on the model', () => this.showPath.emit(row));
    button('edit', 'Edit Gherkin', () => this.edit.emit(row));
    button('delete', 'Remove', () => this.remove.emit(row), true);
    return box;
  }

  private groupRow(p: ICellRendererParams<GridLine>): HTMLElement {
    const line = p.data;
    const box = el('div', undefined, { className: 'tcg-group' });
    if (line?.kind !== 'group') return box;
    const g = line.group;
    const button = el('button', undefined, { type: 'button', className: 'tcg-group__toggle tm-body-sbold' });
    button.append(glyph(line.collapsed ? 'chevron_right' : 'expand_more'), `${g.label}${g.context ? ` · ${g.context}` : ''}`);
    button.setAttribute('aria-expanded', String(!line.collapsed));
    button.addEventListener('click', () => this.toggleGroup.emit(g.key));
    box.append(
      button, pill(String(g.rows.length), 'neutral', 'Test cases'),
      pill(`+${g.positive}`, 'success', 'Positive'), pill(`−${g.negative}`, 'danger', 'Negative'),
    );
    return box;
  }
}

