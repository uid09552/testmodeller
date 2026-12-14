import {
  ChangeDetectionStrategy, Component, ElementRef, OnDestroy, ViewEncapsulation, effect, inject, input, output, viewChild,
} from '@angular/core';
import type {
  ColDef, GridApi, IGetRowsParams, ICellRendererParams, Theme,
} from 'ag-grid-community';
import { gridTheme } from '../../../../shared/grid/grid-theme';
import { resultLabel } from '../../../models/state/model-editor.store';
import { TestValue } from '../../../../core/api/org-api';
import { loadLines, TestLayout, TestLine } from '../../state/test-case-layout';
import {
  filterParams, GroupKey, linksOf, PAGE_SIZE, sortParam, SortKey, SortState, TestCaseFilters, TestRow,
  toTestRow,
} from '../../state/test-case-view';
import { OrgApi } from '../../../../core/api/org-api';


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
 * The test case table: AG Grid's infinite row model with a Material-token theme (ADR 0069, 0070). It asks
 * the server for 100 rows at a time as they scroll into view and keeps at most 50 blocks, so 100,000 test
 * cases never sit in the browser together. With a grouping, each group is a header line followed by its
 * test cases; a group's rows load when they are scrolled into view and collapsing a group hides them.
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
    .tcg-pill--information { background: var(--mat-sys-secondary-container); color: var(--mat-sys-on-secondary-container); border-color: var(--mat-sys-secondary); }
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
    .tcg-link { display: inline-flex; align-items: center; gap: var(--tm-space-10); margin-right: var(--tm-space-30); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TestCaseGridComponent implements OnDestroy {
  private readonly api = inject(OrgApi);

  readonly filters = input.required<TestCaseFilters>();
  readonly groupBy = input<GroupKey>('none');
  readonly sort = input.required<SortState>();
  /** Why a row is stale, as one sentence; empty when it is not. */
  readonly staleText = input.required<(row: TestRow) => string>();
  readonly summaryOf = input.required<(row: TestRow) => string>();

  readonly sortChange = output<SortKey>();
  readonly edit = output<TestRow>();
  readonly remove = output<TestRow>();
  readonly showPath = output<TestRow>();
  /** Right click (or the Menu key) on a test case row. */
  readonly rowMenu = output<{ row: TestRow; event: MouseEvent }>();
  /** The ticked rows (checkbox column), for the menu of a selection. */
  readonly selectionChange = output<TestRow[]>();
  /** Number of matches, after each load. */
  readonly totalChange = output<number>();
  /** Rows that were just loaded. */
  readonly loaded = output<TestRow[]>();
  readonly failed = output<void>();

  private readonly host = viewChild.required<ElementRef<HTMLElement>>('host');
  private grid: GridApi<TestLine> | null = null;
  private destroyed = false;
  private layout: Promise<TestLayout> | null = null;
  private lastGroups: { groups: TestValue[]; total: number } | null = null;
  private readonly collapsed = new Set<string>();

  constructor() {
    // A new query (filters, grouping, sort) starts from the top.
    effect(() => {
      this.filters();
      this.groupBy();
      this.sort();
      this.collapsed.clear();
      this.reload(true);
    });
    effect(() => {
      const s = this.sort();
      const api = this.grid;
      if (!api) return;
      const current = api.getColumnState().find(c => c.sort);
      if (current?.colId === s.key && current.sort === s.dir) return;
      api.applyColumnState({ state: [{ colId: s.key, sort: s.dir }], defaultState: { sort: null } });
    });
    void this.start();
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.grid?.destroy();
    this.grid = null;
  }

  /** Draws the visible cells again, e.g. when stale reasons arrived. */
  redraw(): void { this.grid?.refreshCells({ force: true }); }

  /** Reads the rows again, keeping the scroll position (after an edit or a removal). */
  reload(fromTop = false): void {
    this.layout = null;
    this.lastGroups = null;
    const api = this.grid;
    if (!api) return;
    if (fromTop) {
      api.purgeInfiniteCache();
      api.ensureIndexVisible(0);
    } else {
      api.refreshInfiniteCache();
    }
  }

  /** Unticks every row (after a bulk action). */
  clearSelection(): void {
    this.grid?.deselectAll();
  }

  private async start(): Promise<void> {
    const ag = await import('ag-grid-community');
    ag.ModuleRegistry.registerModules([ag.AllCommunityModule]);
    const theme: Theme = gridTheme(ag);
    if (this.destroyed) return;
    this.grid = ag.createGrid<TestLine>(this.host().nativeElement, {
      theme,
      rowModelType: 'infinite',
      datasource: { getRows: p => void this.getRows(p) },
      cacheBlockSize: PAGE_SIZE,
      maxBlocksInCache: 50,
      infiniteInitialRowCount: 1,
      columnDefs: this.columns(),
      getRowId: p => p.data.id,
      rowHeight: 64,
      suppressCellFocus: false,
      suppressMovableColumns: true,
      rowSelection: {
        mode: 'multiRow',
        headerCheckbox: false,
        checkboxes: p => p.data?.kind === 'row',
        isRowSelectable: n => n.data?.kind === 'row',
        enableClickSelection: false,
      },
      // The tick column has no header checkbox, so its header needs a name for screen readers (axe: empty-table-header).
      selectionColumnDef: { headerName: 'Select', headerTooltip: 'Tick rows to act on several at once', width: 88 },
      onSelectionChanged: e => this.selectionChange.emit(
        e.api.getSelectedRows().filter(l => l.kind === 'row').map(l => l.row)),
      isFullWidthRow: p => p.rowNode.data?.kind === 'group',
      fullWidthCellRenderer: (p: ICellRendererParams<TestLine>) => this.groupRow(p),
      // The server sorts; the grid only reports header clicks.
      onSortChanged: e => {
        const col = e.api.getColumnState().find(c => c.sort);
        const key = col?.colId as SortKey | undefined;
        if (!key) return;
        const s = this.sort();
        if (s.key !== key || s.dir !== col?.sort) this.sortChange.emit(key);
      },
      preventDefaultOnContextMenu: true,
      onCellContextMenu: e => {
        if (e.data?.kind === 'row' && e.event instanceof MouseEvent) this.rowMenu.emit({ row: e.data.row, event: e.event });
      },
      onRowDoubleClicked: e => {
        if (e.data?.kind === 'row') this.edit.emit(e.data.row);
      },
      // Enter or F2 on a focused row opens it, like double-click (#147).
      onCellKeyDown: e => {
        const key = (e.event as KeyboardEvent | null | undefined)?.key;
        if ((key === 'Enter' || key === 'F2') && e.data?.kind === 'row') this.edit.emit(e.data.row);
      },
      initialState: { sort: { sortModel: [{ colId: this.sort().key, sort: this.sort().dir }] } },
    });
  }

  private async getRows(p: IGetRowsParams): Promise<void> {
    const base = { ...filterParams(this.filters()), ...sortParam(this.sort()) };
    const by = this.groupBy() === 'none' ? null : (this.groupBy() as Exclude<GroupKey, 'none'>);
    const fetchRows = async (query: Record<string, string | number | undefined>) => {
      const page = await this.api.testCaseRows(query);
      return { rows: page.items.map(toTestRow), total: page.total };
    };
    try {
      if (!by) {
        const { rows, total } = await fetchRows({ ...base, offset: p.startRow, limit: p.endRow - p.startRow });
        p.successCallback(rows.map(row => ({ kind: 'row', id: row.test.id, row })), total);
        this.totalChange.emit(total);
        this.loaded.emit(rows);
        return;
      }
      this.layout ??= this.api.testCaseGroups(by, filterParams(this.filters())).then(r => {
        this.lastGroups = { groups: r.groups, total: r.total };
        this.totalChange.emit(r.total);
        return new TestLayout(r.groups, r.total, new Set(this.collapsed));
      });
      const layout = await this.layout;
      const lines = await loadLines(layout, p.startRow, p.endRow, base, by, async q => ({ rows: (await fetchRows(q)).rows }));
      p.successCallback(lines, layout.length);
      this.loaded.emit(lines.flatMap(l => (l.kind === 'row' ? [l.row] : [])));
    } catch {
      this.layout = null;
      p.failCallback();
      this.failed.emit();
    }
  }

  /** Collapses or expands a group: the layout changes, nothing is read again. */
  private toggle(key: string): void {
    const g = this.lastGroups;
    const api = this.grid;
    if (!g || !api) return;
    if (this.collapsed.has(key)) this.collapsed.delete(key);
    else this.collapsed.add(key);
    const layout = new TestLayout(g.groups, g.total, new Set(this.collapsed));
    this.layout = Promise.resolve(layout);
    api.setRowCount(layout.length, true);
    api.refreshInfiniteCache();
  }

  private rowOf(p: ICellRendererParams<TestLine>): TestRow | null {
    return p.data?.kind === 'row' ? p.data.row : null;
  }

  private columns(): ColDef<TestLine>[] {
    const sorted: ColDef<TestLine> = { sortable: true, suppressHeaderMenuButton: true };
    const plain: ColDef<TestLine> = { sortable: false, suppressHeaderMenuButton: true };
    const get = (f: (r: TestRow) => string) => (p: { data?: TestLine }) => (p.data?.kind === 'row' ? f(p.data.row) : '');
    const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
    return [
      {
        ...sorted, colId: 'ref', headerName: 'ID', width: 110, valueGetter: get(r => r.ref),
        cellRenderer: (p: ICellRendererParams<TestLine>) => el('code', String(p.value ?? '')),
      },
      {
        ...sorted, colId: 'polarity', headerName: 'Type', width: 110, valueGetter: get(r => r.test.polarity),
        cellRenderer: (p: ICellRendererParams<TestLine>) => {
          if (!this.rowOf(p)) return el('span');
          return p.value === 'positive'
            ? pill('Positive', 'information', undefined, 'add_circle')
            : pill('Negative', 'neutral', undefined, 'do_not_disturb_on');
        },
      },
      {
        ...sorted, colId: 'category', headerName: 'Category', width: 120, valueGetter: get(r => r.test.category),
        cellRenderer: (p: ICellRendererParams<TestLine>) => (this.rowOf(p) ? pill(cap(String(p.value)), 'neutral') : el('span')),
      },
      {
        ...sorted, colId: 'name', headerName: 'Test case', width: 0, flex: 1, minWidth: 260,
        valueGetter: get(r => r.test.name),
        cellRenderer: (p: ICellRendererParams<TestLine>) => this.nameCell(p),
      },
      {
        ...sorted, colId: 'status', headerName: 'Status', width: 120, valueGetter: get(r => r.status),
        cellRenderer: (p: ICellRendererParams<TestLine>) => {
          if (!this.rowOf(p)) return el('span');
          const v = String(p.value);
          return pill(cap(v), v === 'approved' ? 'success' : v === 'deprecated' ? 'warning' : 'neutral');
        },
      },
      {
        ...sorted, colId: 'origin', headerName: 'Origin', width: 110, valueGetter: get(r => r.origin),
        cellRenderer: (p: ICellRendererParams<TestLine>) => (this.rowOf(p) ? pill(p.value === 'ai' ? 'AI' : cap(String(p.value)), p.value === 'ai' ? 'information' : 'neutral') : el('span')),
      },
      {
        ...plain, colId: 'path', headerName: 'Location', width: 220,
        valueGetter: get(r => `${r.componentName} › ${r.featureName}`),
        cellRenderer: (p: ICellRendererParams<TestLine>) => {
          const row = this.rowOf(p);
          const box = el('div');
          if (!row) return box;
          box.append(
            el('div', `${row.componentName} › ${row.featureName}`),
            el('div', row.modelId ? `${row.modelName} › ${row.stateLabel}` : row.modelName, { className: 'tm-body-sm' }),
          );
          return box;
        },
      },
      {
        ...plain, colId: 'links', headerName: 'Azure DevOps and links', width: 220,
        cellRenderer: (p: ICellRendererParams<TestLine>) => this.linksCell(p),
      },
      {
        colId: 'actions', headerName: 'Actions', width: 130, sortable: false, pinned: 'right',
        cellRenderer: (p: ICellRendererParams<TestLine>) => this.actionsCell(p),
      },
    ];
  }

  private nameCell(p: ICellRendererParams<TestLine>): HTMLElement {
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

  /** Azure DevOps links first, with what they point to (work item, pull request, repository); then other links. */
  private linksCell(p: ICellRendererParams<TestLine>): HTMLElement {
    const box = el('div');
    const row = this.rowOf(p);
    if (!row) return box;
    const links = linksOf(row.test).sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'azure-devops' ? -1 : 1));
    for (const l of links) {
      const a = el('a', undefined, { href: l.url, target: '_blank', rel: 'noopener noreferrer', className: 'tcg-link' });
      a.title = `${l.role}: ${l.url}`;
      a.append(glyph(l.kind === 'azure-devops' ? 'assignment' : 'open_in_new'), el('span', l.kind === 'azure-devops' ? `${l.text}` : `${l.role}: ${l.text}`));
      if (l.kind === 'azure-devops') a.append(el('span', ` (${l.role.toLowerCase()})`, { className: 'tm-body-sm' }));
      box.append(a);
    }
    if (!links.length) box.textContent = 'None';
    return box;
  }

  private actionsCell(p: ICellRendererParams<TestLine>): HTMLElement {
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
    button('delete', `Delete test case ${row.ref}`, () => this.remove.emit(row), true);
    return box;
  }

  private groupRow(p: ICellRendererParams<TestLine>): HTMLElement {
    const box = el('div', undefined, { className: 'tcg-group' });
    // A full-width row has no cell of its own; the box is its cell, or the row is empty to a screen reader (axe:
    // aria-required-children).
    box.setAttribute('role', 'gridcell');
    const line = p.data;
    if (line?.kind !== 'group') return box;
    const open = !line.collapsed;
    const button = el('button', undefined, { type: 'button', className: 'tcg-group__toggle tm-body-sbold' });
    button.append(glyph(open ? 'expand_more' : 'chevron_right'), line.group.label);
    button.setAttribute('aria-expanded', String(open));
    button.setAttribute('aria-label', `${line.group.label}, ${line.group.count} test case${line.group.count === 1 ? '' : 's'}`);
    button.addEventListener('click', () => this.toggle(line.group.key));
    box.append(button, pill(String(line.group.count), 'neutral', 'Test cases'));
    return box;
  }
}
