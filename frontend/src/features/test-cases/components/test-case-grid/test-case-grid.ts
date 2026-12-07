import {
  ChangeDetectionStrategy, Component, ElementRef, OnDestroy, ViewEncapsulation, effect, input, output, viewChild,
} from '@angular/core';
import type {
  ColDef, GridApi, IDatasource, ICellRendererParams, Theme,
} from 'ag-grid-community';
import { gridTheme } from '../../../../shared/grid/grid-theme';
import { resultLabel, safeExternalUrl } from '../../../models/state/model-editor.store';
import { PAGE_SIZE, SortKey, SortState, TestRow } from '../../state/test-case-view';

/** Reads rows `offset` to `offset + limit` of the current filter; `total` is the number of matches. */
export type RowLoader = (offset: number, limit: number) => Promise<{ rows: TestRow[]; total: number }>;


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

/**
 * The test case table: AG Grid's infinite row model with a Material-token theme (ADR 0069). It asks the
 * loader for 100 rows at a time as they scroll into view and keeps at most 50 blocks, so 100,000 test cases
 * never sit in the browser together.
 */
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
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TestCaseGridComponent implements OnDestroy {
  /** Reads a range of rows; a new function (new filter) makes the grid load from the top. */
  readonly loader = input.required<RowLoader>();
  readonly sort = input.required<SortState>();
  /** Why a row is stale, as one sentence; empty when it is not. */
  readonly staleText = input.required<(row: TestRow) => string>();
  readonly summaryOf = input.required<(row: TestRow) => string>();

  readonly sortChange = output<SortKey>();
  readonly edit = output<TestRow>();
  readonly remove = output<TestRow>();
  readonly showPath = output<TestRow>();
  /** Number of matches, after each load. */
  readonly totalChange = output<number>();
  /** Rows that were just loaded. */
  readonly loaded = output<TestRow[]>();
  readonly failed = output<void>();

  private readonly host = viewChild.required<ElementRef<HTMLElement>>('host');
  private api: GridApi<TestRow> | null = null;
  private destroyed = false;

  constructor() {
    effect(() => {
      const loader = this.loader();
      this.api?.setGridOption('datasource', this.datasource(loader));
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

  /** Draws the visible cells again, e.g. when stale reasons arrived. */
  redraw(): void { this.api?.refreshCells({ force: true }); }

  /** Reads the rows again, keeping the scroll position (after an edit or a removal). */
  reload(): void { this.api?.refreshInfiniteCache(); }

  private datasource(loader: RowLoader): IDatasource {
    return {
      getRows: params => {
        loader(params.startRow, params.endRow - params.startRow).then(({ rows, total }) => {
          if (this.destroyed || this.loader() !== loader) { params.failCallback(); return; }
          params.successCallback(rows, total);
          this.totalChange.emit(total);
          this.loaded.emit(rows);
        }).catch(() => {
          params.failCallback();
          this.failed.emit();
        });
      },
    };
  }

  private async start(): Promise<void> {
    const ag = await import('ag-grid-community');
    ag.ModuleRegistry.registerModules([ag.AllCommunityModule]);
    const theme: Theme = gridTheme(ag);
    if (this.destroyed) return;
    this.api = ag.createGrid<TestRow>(this.host().nativeElement, {
      theme,
      rowModelType: 'infinite',
      datasource: this.datasource(this.loader()),
      cacheBlockSize: PAGE_SIZE,
      maxBlocksInCache: 50,
      columnDefs: this.columns(),
      getRowId: p => p.data.test.id,
      rowHeight: 64,
      suppressCellFocus: false,
      suppressMovableColumns: true,
      // The server sorts; the grid only reports header clicks.
      onSortChanged: e => {
        const col = e.api.getColumnState().find(c => c.sort);
        const key = col?.colId as SortKey | undefined;
        if (!key) return;
        const s = this.sort();
        if (s.key !== key || s.dir !== col?.sort) this.sortChange.emit(key);
      },
      onRowDoubleClicked: e => {
        if (e.data) this.edit.emit(e.data);
      },
      initialState: { sort: { sortModel: [{ colId: this.sort().key, sort: this.sort().dir }] } },
    });
  }

  private rowOf(p: ICellRendererParams<TestRow>): TestRow | null {
    return p.data ?? null;
  }

  private columns(): ColDef<TestRow>[] {
    // Only the number and the name sort: the server sorts them with an index.
    const sorted: ColDef<TestRow> = { sortable: true, suppressHeaderMenuButton: true };
    const plain: ColDef<TestRow> = { sortable: false, suppressHeaderMenuButton: true };
    return [
      {
        ...sorted, colId: 'ref', headerName: 'ID', width: 120,
        valueGetter: p => p.data?.ref ?? '',
        cellRenderer: (p: ICellRendererParams<TestRow>) => el('code', String(p.value ?? '')),
      },
      { ...plain, colId: 'component', headerName: 'Component', width: 140, valueGetter: p => p.data?.componentName ?? '' },
      { ...plain, colId: 'feature', headerName: 'Scenario', width: 140, valueGetter: p => p.data?.featureName ?? '' },
      {
        ...plain, colId: 'model', headerName: 'Model', width: 170,
        valueGetter: p => p.data?.modelName ?? '',
        cellRenderer: (p: ICellRendererParams<TestRow>) => {
          const row = this.rowOf(p);
          const box = el('div');
          if (!row) return box;
          box.append(el('div', row.modelName), el('div', row.stateLabel, { className: 'tm-body-sm' }));
          return box;
        },
      },
      {
        ...sorted, colId: 'name', headerName: 'Test case', width: 0, flex: 1, minWidth: 260,
        valueGetter: p => p.data?.test.name ?? '',
        cellRenderer: (p: ICellRendererParams<TestRow>) => this.nameCell(p),
      },
      {
        ...plain, colId: 'category', headerName: 'Category', width: 120,
        valueGetter: p => p.data?.test.category ?? '',
        cellRenderer: (p: ICellRendererParams<TestRow>) => (p.data ? pill(String(p.value), 'neutral') : el('span')),
      },
      {
        ...plain, colId: 'polarity', headerName: 'Type', width: 110,
        valueGetter: p => p.data?.test.polarity ?? '',
        cellRenderer: (p: ICellRendererParams<TestRow>) => {
          if (!p.data) return el('span');
          return p.value === 'positive'
            ? pill('Positive', 'success', undefined, 'add_circle')
            : pill('Negative', 'danger', undefined, 'do_not_disturb_on');
        },
      },
      {
        colId: 'links', headerName: 'Links', width: 150, sortable: false,
        cellRenderer: (p: ICellRendererParams<TestRow>) => this.linksCell(p),
      },
      {
        colId: 'actions', headerName: '', width: 130, sortable: false, pinned: 'right',
        headerComponentParams: { ariaLabel: 'Actions' },
        cellRenderer: (p: ICellRendererParams<TestRow>) => this.actionsCell(p),
      },
    ];
  }

  private nameCell(p: ICellRendererParams<TestRow>): HTMLElement {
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

  private linksCell(p: ICellRendererParams<TestRow>): HTMLElement {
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

  private actionsCell(p: ICellRendererParams<TestRow>): HTMLElement {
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
    if (row.modelId) button('route', 'Show path on the model', () => this.showPath.emit(row));
    button('edit', 'Edit Gherkin', () => this.edit.emit(row));
    button('delete', 'Remove', () => this.remove.emit(row), true);
    return box;
  }
}
