import {
  ChangeDetectionStrategy, Component, ElementRef, OnDestroy, ViewEncapsulation, effect, inject, input, output,
  untracked, viewChild,
} from '@angular/core';
import type {
  ColDef, GridApi, ICellRendererParams, IDatasource, IGetRowsParams, SortModelItem,
} from 'ag-grid-community';
import {
  RiskLevel, Threat, ThreatGroup, ThreatGroupBy, ThreatModelApi,
} from '../../../../core/api/threat-model-api';
import { gridTheme } from '../../../../shared/grid/grid-theme';
import { FLAG_TEXT, aiMark, label, levelText } from '../../state/threat-model-view';
import {
  SortSpec, ThreatFilters, ThreatLayout, ThreatLine, filterParams, loadLines, sortParam,
} from './threat-grid-source';

/** Where the column widths and the sort are remembered. */
const STORAGE_KEY = 'tm.threat-grid.v1';
/** Rows per request; the grid keeps at most `MAX_BLOCKS` of them. */
const BLOCK = 100;
const MAX_BLOCKS = 50;

interface Saved { widths?: Record<string, number>; sort?: SortSpec[] }

function readSaved(): Saved {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Saved;
  } catch {
    return {};
  }
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, className?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

/** A Material Symbols glyph (the grid's cells are plain DOM, so no `<mat-icon>`). */
function glyph(name: string): HTMLElement {
  const i = el('span', name, 'material-symbols-outlined tg-icon');
  i.setAttribute('aria-hidden', 'true');
  return i;
}

const LEVEL_VARIANT: Record<RiskLevel, string> = {
  low: 'neutral', moderate: 'caution', high: 'warning', critical: 'danger',
};

/** A status label: text always, so colour is never the only signal. */
function pill(text: string, variant = 'neutral'): HTMLElement {
  return el('span', text, `tg-pill tg-pill--${variant} tm-body-sm`);
}

/**
 * The threat table (ADR 0047): AG Grid's infinite row model over the server's filtered, sorted
 * and paged threat list, so 10,000 threats load only as far as they are scrolled. Grouping
 * puts a header line before each group's threats; a group's threats load when it is scrolled
 * into view, and collapsing a group hides them.
 */
@Component({
  selector: 'tm-threat-grid',
  template: `<div #host class="grid" role="region" aria-label="Threats"></div>`,
  // None: the cells are built by AG Grid outside Angular's view, so scoped styles would not reach them.
  encapsulation: ViewEncapsulation.None,
  styles: `
    tm-threat-grid { display: block; }
    tm-threat-grid .grid { height: max(24rem, 70vh); width: 100%; }
    .tg-icon { font-size: var(--tm-icon); width: var(--tm-icon); height: var(--tm-icon); vertical-align: middle; }
    .tg-pill {
      display: inline-flex; align-items: center; gap: var(--tm-space-10);
      padding: 0 var(--tm-space-30);
      border-radius: var(--mat-sys-corner-full);
      border: var(--tm-border-default) solid var(--mat-sys-outline-variant);
      background: var(--mat-sys-surface-container-highest);
      color: var(--mat-sys-on-surface-variant);
    }
    .tg-pill--information { background: var(--mat-sys-secondary-container); color: var(--mat-sys-on-secondary-container); }
    .tg-pill--caution { background: var(--tm-caution-container); color: var(--tm-caution); border-color: var(--tm-caution); }
    .tg-pill--warning { background: var(--tm-warning-container); color: var(--tm-warning); border-color: var(--tm-warning); }
    .tg-pill--danger { background: var(--mat-sys-error-container); color: var(--mat-sys-on-error-container); border-color: var(--mat-sys-error); }
    .tg-id { font: var(--tm-code-sm); }
    .tg-row--current { box-shadow: inset var(--tm-border-emphasis) 0 0 var(--mat-sys-primary); }
    .tg-group {
      display: flex; align-items: center; gap: var(--tm-space-40); height: 100%;
      padding: 0 var(--tm-space-40);
      background: var(--mat-sys-surface-container);
    }
    .tg-group__toggle {
      display: inline-flex; align-items: center; gap: var(--tm-space-20);
      border: 0; background: transparent; color: var(--mat-sys-on-surface); cursor: pointer;
      padding: var(--tm-space-20) var(--tm-space-30); border-radius: var(--mat-sys-corner-small);
      font: var(--mat-sys-label-large);
    }
    .tg-group__toggle:hover { background: var(--tm-hover); }
    .tg-group__toggle:focus-visible { outline: var(--tm-border-selected) solid var(--mat-sys-primary); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ThreatGridComponent implements OnDestroy {
  private readonly tmApi = inject(ThreatModelApi);

  readonly threatModelId = input.required<string>();
  readonly filters = input.required<ThreatFilters>();
  readonly groupBy = input<ThreatGroupBy | null>(null);
  /** Changes when threats changed on the server: the table reloads what it shows. */
  readonly revision = input<unknown>(null);
  /** The threat open in the editor, marked in the table. */
  readonly selectedId = input<string | null>(null);
  /** The names of a threat's targets, as one line. */
  readonly targetText = input.required<(t: Threat) => string>();

  readonly open = output<Threat>();
  readonly checkedChange = output<string[]>();
  /** A right click (or the Menu key) on a threat row: the view opens its context menu. */
  readonly rowMenu = output<{ threat: Threat; event: MouseEvent }>();
  /** How many threats match the filters, after each load. */
  readonly totalChange = output<number>();
  /** A page could not be loaded; `retry()` tries again. */
  readonly loadError = output<void>();

  private readonly host = viewChild.required<ElementRef<HTMLElement>>('host');
  private api: GridApi<ThreatLine> | null = null;
  private destroyed = false;
  private readonly saved = readSaved();
  /** The groups of the current query, loaded once per query. */
  private layout: Promise<ThreatLayout> | null = null;
  private lastGroups: { groups: ThreatGroup[]; total: number } | null = null;
  private readonly collapsed = new Set<string>();

  constructor() {
    // A new query starts from the top; a new revision reloads in place.
    effect(() => {
      this.filters();
      this.groupBy();
      this.threatModelId();
      untracked(() => {
        this.collapsed.clear();
        this.reload(true);
      });
    });
    effect(() => {
      this.revision();
      untracked(() => this.reload(false));
    });
    effect(() => {
      this.selectedId();
      untracked(() => this.api?.redrawRows());
    });
    // Target names arrive with the threat model, possibly after the first rows.
    effect(() => {
      this.targetText();
      untracked(() => this.api?.refreshCells({ columns: ['targets'], force: true }));
    });
    void this.start();
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.api?.destroy();
    this.api = null;
  }

  /** Loads what the table shows again, after a failed load. */
  retry(): void {
    this.reload(false);
  }

  /** Unticks every row (after a bulk action). */
  clearChecked(): void {
    this.api?.deselectAll();
  }

  private reload(fromTop: boolean): void {
    this.layout = null;
    this.lastGroups = null;
    const api = this.api;
    if (!api) return;
    if (fromTop) {
      api.deselectAll();
      api.purgeInfiniteCache();
      api.ensureIndexVisible(0);
    } else {
      api.refreshInfiniteCache();
    }
  }

  private async start(): Promise<void> {
    const ag = await import('ag-grid-community');
    ag.ModuleRegistry.registerModules([ag.AllCommunityModule]);
    if (this.destroyed) return;
    const sort = this.saved.sort ?? [];
    this.api = ag.createGrid<ThreatLine>(this.host().nativeElement, {
      theme: gridTheme(ag),
      columnDefs: this.columns(),
      rowModelType: 'infinite',
      datasource: this.datasource(),
      cacheBlockSize: BLOCK,
      maxBlocksInCache: MAX_BLOCKS,
      infiniteInitialRowCount: 1,
      getRowId: p => p.data.id,
      rowHeight: 32,
      headerHeight: 32,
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
      isFullWidthRow: p => p.rowNode.data?.kind === 'group',
      fullWidthCellRenderer: (p: ICellRendererParams<ThreatLine>) => this.groupRow(p),
      rowClassRules: { 'tg-row--current': p => !!p.data && p.data.id === this.selectedId() },
      getLocaleText: p => (p.key === 'noRowsToShow' ? this.emptyText() : p.defaultValue),
      onSelectionChanged: e => this.checkedChange.emit(
        e.api.getSelectedRows().filter(l => l.kind === 'row').map(l => l.id)),
      preventDefaultOnContextMenu: true,
      onCellContextMenu: e => {
        if (e.data?.kind === 'row' && e.event instanceof MouseEvent) this.rowMenu.emit({ threat: e.data.threat, event: e.event });
      },
      onRowDoubleClicked: e => {
        if (e.data?.kind === 'row') this.open.emit(e.data.threat);
      },
      onCellKeyDown: e => {
        const key = (e.event as KeyboardEvent | null | undefined)?.key;
        if ((key !== 'Enter' && key !== 'F2') || !e.data) return;
        if (e.data.kind === 'row') this.open.emit(e.data.threat);
        else this.toggle(e.data.group.key);
      },
      onSortChanged: e => this.save({ sort: this.toSort(e.api.getColumnState().filter(c => c.sort)
        .sort((a, b) => (a.sortIndex ?? 0) - (b.sortIndex ?? 0))
        .map(c => ({ colId: c.colId, sort: c.sort! }))) }),
      onColumnResized: e => {
        if (!e.finished) return;
        const widths: Record<string, number> = {};
        for (const c of e.api.getColumnState()) if (c.width) widths[c.colId] = c.width;
        this.save({ widths });
      },
      initialState: sort.length
        ? { sort: { sortModel: sort.map(s => ({ colId: s.field, sort: s.dir })) } }
        : undefined,
    });
  }

  /** Why the table is empty: no threats at all, or none that match. */
  private emptyText(): string {
    const f = this.filters();
    const filtered = !!f.q.trim() || [f.status, f.category, f.origin, f.level, f.target, f.flag, f.priority].some(x => x.length);
    return filtered
      ? 'No threats match the filters. Clear filters to see all threats.'
      : 'No threats yet. Add one, or let the STRIDE rules suggest candidates from the architecture.';
  }

  private save(part: Saved): void {
    Object.assign(this.saved, part);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.saved));
    } catch {
      // Storage full or blocked: the table still works, it just forgets.
    }
  }

  private toSort(model: SortModelItem[]): SortSpec[] {
    return model.map(m => ({ field: m.colId, dir: m.sort }));
  }

  private datasource(): IDatasource {
    return {
      getRows: (p: IGetRowsParams) => void this.getRows(p),
    };
  }

  private async getRows(p: IGetRowsParams): Promise<void> {
    const id = this.threatModelId();
    const by = this.groupBy();
    const filters = filterParams(this.filters());
    const base = { ...filters, ...sortParam(this.toSort(p.sortModel)) };
    const fetch = (params: Record<string, string>) => this.tmApi.threatPage(id, params);
    try {
      if (!by) {
        const page = await fetch({ ...base, offset: String(p.startRow), limit: String(p.endRow - p.startRow) });
        p.successCallback(page.items.map(t => ({ kind: 'row', id: t.id, threat: t })), page.total);
        this.totalChange.emit(page.total);
        return;
      }
      this.layout ??= this.tmApi.threatGroups(id, by, filters).then(r => {
        this.lastGroups = { groups: r.groups, total: r.total };
        this.totalChange.emit(r.total);
        return new ThreatLayout(r.groups, r.total, new Set(this.collapsed));
      });
      const layout = await this.layout;
      const lines = await loadLines(layout, p.startRow, p.endRow, base, by, fetch);
      p.successCallback(lines, layout.length);
    } catch {
      this.layout = null;
      p.failCallback();
      this.loadError.emit();
    }
  }

  /** Collapses or expands a group: the layout changes, the loaded threats stay cached by the server. */
  private toggle(key: string): void {
    const g = this.lastGroups;
    const api = this.api;
    if (!g || !api) return;
    if (this.collapsed.has(key)) this.collapsed.delete(key);
    else this.collapsed.add(key);
    const layout = new ThreatLayout(g.groups, g.total, new Set(this.collapsed));
    this.layout = Promise.resolve(layout);
    api.setRowCount(layout.length, true);
    api.refreshInfiniteCache();
  }

  private groupRow(p: ICellRendererParams<ThreatLine>): HTMLElement {
    const box = el('div', undefined, 'tg-group');
    // A full-width row has no cell of its own; the box is its cell, or the row is empty to a screen reader (axe:
    // aria-required-children).
    box.setAttribute('role', 'gridcell');
    const line = p.data;
    if (line?.kind !== 'group') return box;
    const open = !line.collapsed;
    const btn = el('button', undefined, 'tg-group__toggle');
    btn.type = 'button';
    btn.setAttribute('aria-expanded', String(open));
    btn.setAttribute('aria-label', `${line.group.label}, ${line.group.count} threat${line.group.count === 1 ? '' : 's'}`);
    btn.append(glyph(open ? 'expand_more' : 'chevron_right'), el('span', line.group.label));
    btn.addEventListener('click', () => this.toggle(line.group.key));
    const count = pill(String(line.group.count));
    count.setAttribute('aria-hidden', 'true');
    box.append(btn, count);
    return box;
  }

  private columns(): ColDef<ThreatLine>[] {
    const widths = this.saved.widths ?? {};
    const col = (
      colId: string, headerName: string, width: number, get: (t: Threat) => string, sortable = true,
    ): ColDef<ThreatLine> => ({
      colId, headerName, sortable, width: widths[colId] ?? width, suppressHeaderMenuButton: true,
      valueGetter: v => (v.data?.kind === 'row' ? get(v.data.threat) : ''),
    });
    const threatOf = (v: ICellRendererParams<ThreatLine>) => (v.data?.kind === 'row' ? v.data.threat : null);
    return [
      {
        ...col('displayId', 'ID', 96, t => t.displayId),
        cellRenderer: (v: ICellRendererParams<ThreatLine>) => el('code', String(v.value ?? ''), 'tg-id'),
      },
      {
        ...col('title', 'Threat', 0, t => `${t.title}${aiMark(t)}`),
        width: widths['title'], flex: widths['title'] ? undefined : 1, minWidth: 240,
        tooltipValueGetter: v => (v.data?.kind === 'row' ? v.data.threat.title : undefined),
      },
      col('category', 'Category', 170, t => label(t.category)),
      col('targets', 'Targets', 180, t => this.targetText()(t), false),
      {
        ...col('status', 'Status', 130, t => (t.status === 'candidate' ? '◌ Candidate' : label(t.effectiveStatus ?? t.status))),
        cellRenderer: (v: ICellRendererParams<ThreatLine>) => {
          const t = threatOf(v);
          return t ? pill(String(v.value), t.status === 'candidate' ? 'information' : 'neutral') : el('span');
        },
      },
      col('origin', 'Origin', 100, t => (t.origin === 'rule' ? 'Rule' : t.origin === 'ai' ? '✦ AI' : 'Manual')),
      {
        ...col('currentScore', 'Current risk', 140, t => levelText(t.currentLevel)),
        cellRenderer: (v: ICellRendererParams<ThreatLine>) => {
          const t = threatOf(v);
          if (!t) return el('span');
          return pill(String(v.value), t.currentLevel ? LEVEL_VARIANT[t.currentLevel] : 'neutral');
        },
      },
      col('treatment', 'Treatment', 120, t => label(t.treatment)),
      col('priority', 'Priority', 100, t => (t.priority ? label(t.priority) : '')),
      col('riskOwner', 'Owner', 130, t => t.riskOwner ?? ''),
      col('dueDate', 'Due', 110, t => t.dueDate ?? ''),
      {
        ...col('flags', 'Flags', 200, t => t.flags.map(f => FLAG_TEXT[f]).join('; '), false),
        tooltipValueGetter: v => (v.value ? String(v.value) : undefined),
      },
    ];
  }
}
