import {
  ChangeDetectionStrategy, Component, ElementRef, OnDestroy, effect, input, output, viewChild,
} from '@angular/core';
import { iconPen, iconRoute, iconTrashcan } from '@siemens/ix-icons/icons';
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

function pill(text: string, variant: string, title?: string): HTMLElement {
  const p = el('ix-pill', text, { variant });
  if (title) p.title = title;
  return p;
}

/** The test case table (ADR 0025 follow-up): AG Grid with the iX theme, loaded on first view. */
@Component({
  selector: 'tm-test-case-grid',
  template: `<div #host class="grid" role="region" aria-label="Test cases"></div>`,
  styles: `
    :host { display: block; }
    .grid { height: max(24rem, 60vh); width: 100%; }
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
    const [ag, ix] = await Promise.all([import('ag-grid-community'), import('@siemens/ix-aggrid')]);
    ag.ModuleRegistry.registerModules([ag.AllCommunityModule]);
    const theme: Theme = await ix.getIxThemeAsync(() => ag);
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
          box.append(el('div', row.modelName), el('div', row.stateLabel, { className: 'typography-body-sm' }));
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
          pill(p.value === 'positive' ? 'Positive' : 'Negative', p.value === 'positive' ? 'success' : 'danger'),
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
    const head = el('div', row.test.name, { className: 'typography-body-sbold' });
    const stale = this.staleText()(row);
    if (stale) head.append(' ', pill('Stale', 'warning', stale));
    if (row.test.lastResult) {
      const r = row.test.lastResult;
      const variant = r.status === 'passed' ? 'success' : r.status === 'skipped' ? 'neutral' : 'danger';
      head.append(' ', pill(resultLabel(r.status), variant, r.message ?? 'Latest result'));
    }
    box.append(head, el('div', this.summaryOf()(row), { className: 'typography-body-sm' }));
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
    const box = el('div');
    box.style.cssText = 'display:flex;align-items:center;gap:var(--si-sys-sizing-spacing-x-20)';
    const row = this.rowOf(p);
    if (!row) return box;
    const button = (icon: string, label: string, run: () => void, variant = 'tertiary'): void => {
      const b = el('ix-icon-button', undefined, { icon, variant, size: '16', iconColor: undefined });
      b.setAttribute('aria-label', label);
      b.title = label;
      b.addEventListener('click', e => { e.stopPropagation(); run(); });
      box.append(b);
    };
    button(iconRoute, 'Show path on the model', () => this.showPath.emit(row));
    button(iconPen, 'Edit Gherkin', () => this.edit.emit(row));
    button(iconTrashcan, 'Remove', () => this.remove.emit(row), 'danger-tertiary');
    return box;
  }

  private groupRow(p: ICellRendererParams<GridLine>): HTMLElement {
    const line = p.data;
    const box = el('div');
    box.style.cssText = 'display:flex;align-items:center;gap:var(--si-sys-sizing-spacing-x-40)';
    if (line?.kind !== 'group') return box;
    const g = line.group;
    const button = el('ix-button', `${g.label}${g.context ? ` · ${g.context}` : ''}`, {
      variant: 'subtle-tertiary', icon: undefined,
    });
    button.setAttribute('aria-expanded', String(!line.collapsed));
    button.addEventListener('click', () => this.toggleGroup.emit(g.key));
    box.append(
      button, ' ', el('ix-pill', String(g.rows.length), { variant: 'neutral' }), ' ',
      pill(`+${g.positive}`, 'success', 'Positive'), ' ', pill(`−${g.negative}`, 'danger', 'Negative'),
    );
    return box;
  }
}

