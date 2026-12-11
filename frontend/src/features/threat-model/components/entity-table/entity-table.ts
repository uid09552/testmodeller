import {
  ChangeDetectionStrategy, Component, computed, ElementRef, input, output, signal, viewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { EmptyStateComponent } from '../../../../shared/components/empty-state/empty-state';
import { ContextMenuComponent, MenuAction } from '../../../../shared/components/context-menu/context-menu';
import { fv } from '../../../../core/ui/form-events';
import { SavedViewsComponent } from '../../../../shared/components/saved-views/saved-views';

/** A column: what it shows, and how it sorts (defaults to the text). */
export interface Column<T> {
  key: string;
  label: string;
  text: (row: T) => string;
  sort?: (row: T) => string | number;
  /** A CSS length (a token) below which the column does not shrink; the table scrolls sideways instead. The first column defaults to 15 rem. */
  minWidth?: string;
}

/**
 * Sortable, filterable table of a threat model's entities. Rows are reached
 * by keyboard: arrows move between rows and Enter opens the row's editor.
 * With `selectable`, a checkbox per row feeds bulk actions. A right click (or the Menu key) on a row opens its
 * context menu: *Edit* and the quick edits the view passes in `actions`.
 */
@Component({
  selector: 'tm-entity-table',
  imports: [MatButtonModule, MatCheckboxModule, MatFormFieldModule, MatIconModule, MatInputModule, EmptyStateComponent, ContextMenuComponent, SavedViewsComponent],
  templateUrl: './entity-table.html',
  styleUrl: './entity-table.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class EntityTableComponent<T extends { id: string }> {
  readonly rows = input.required<T[]>();
  readonly columns = input.required<Column<T>[]>();
  readonly caption = input.required<string>();
  readonly selectable = input(false);
  readonly selectedId = input<string | null>(null);
  /** Text shown when there are no rows at all. */
  readonly emptyText = input('Nothing here yet.');
  /** Title of the empty state; say what is missing ("No assets yet"). */
  readonly emptyHeader = input('Nothing here yet');
  /** Quick edits of a row for its context menu, after *Edit* (status, duplicate, delete…). */
  readonly actions = input<((row: T) => MenuAction[]) | null>(null);
  /** Quick edits for the ticked rows (`selectable`): a right click on a ticked row, with several ticked, opens these. */
  readonly selectionActions = input<((ids: string[]) => MenuAction[]) | null>(null);
  /** With both set, the toolbar has *Views*: saved filter and sort of this table for the project (ADR 0075). */
  readonly viewProjectId = input<string | null>(null);
  readonly viewArea = input<string | null>(null);
  readonly open = output<T>();
  readonly checkedChange = output<string[]>();

  readonly fv = fv;
  readonly filter = signal('');
  readonly sortKey = signal<string | null>(null);
  readonly sortDir = signal<1 | -1>(1);
  readonly checked = signal<ReadonlySet<string>>(new Set());
  private readonly body = viewChild<ElementRef<HTMLElement>>('body');
  private readonly menu = viewChild(ContextMenuComponent);

  /** The heading of the open menu: the count when it acts on a selection. */
  readonly menuHeading = signal('');

  onContext(e: MouseEvent, row: T): void {
    const ids = [...this.checked()];
    const forSelection = this.selectionActions();
    if (forSelection && ids.length > 1 && this.checked().has(row.id)) {
      this.menuHeading.set(`${ids.length} rows selected`);
      this.menu()?.open(e, forSelection(ids));
      return;
    }
    this.menuHeading.set('');
    const more = this.actions()?.(row) ?? [];
    this.menu()?.open(e, [
      { label: 'Edit', icon: 'edit', hint: 'Enter', run: () => this.open.emit(row) },
      ...more.map((a, i) => (i === 0 ? { ...a, divider: true } : a)),
    ]);
  }

  readonly visible = computed(() => {
    const q = this.filter().trim().toLowerCase();
    const cols = this.columns();
    let rows = this.rows();
    if (q) rows = rows.filter(r => cols.some(c => c.text(r).toLowerCase().includes(q)));
    const key = this.sortKey();
    const col = cols.find(c => c.key === key);
    if (col) {
      const v = col.sort ?? col.text;
      const dir = this.sortDir();
      rows = [...rows].sort((a, b) => {
        const x = v(a), y = v(b);
        return (x < y ? -1 : x > y ? 1 : 0) * dir;
      });
    }
    return rows;
  });

  readonly allChecked = computed(() =>
    this.visible().length > 0 && this.visible().every(r => this.checked().has(r.id)));

  /** What a saved view of this table holds: the filter text and the sort. */
  readonly viewState = computed<Record<string, unknown>>(() => ({
    filter: this.filter(), sortKey: this.sortKey(), sortDir: this.sortDir(),
  }));

  /** Sets filter and sort from a saved view; a sort column this table no longer has is dropped. */
  applyView(state: Record<string, unknown>): void {
    this.filter.set(typeof state['filter'] === 'string' ? state['filter'] : '');
    const key = state['sortKey'];
    const known = typeof key === 'string' && this.columns().some(c => c.key === key);
    this.sortKey.set(known ? (key as string) : null);
    this.sortDir.set(state['sortDir'] === -1 ? -1 : 1);
  }

  sortBy(key: string): void {
    if (this.sortKey() === key) this.sortDir.update(d => (d === 1 ? -1 : 1));
    else { this.sortKey.set(key); this.sortDir.set(1); }
  }

  ariaSort(key: string): 'ascending' | 'descending' | 'none' {
    if (this.sortKey() !== key) return 'none';
    return this.sortDir() === 1 ? 'ascending' : 'descending';
  }

  toggle(id: string): void {
    const next = new Set(this.checked());
    if (!next.delete(id)) next.add(id);
    this.setChecked(next);
  }

  toggleAll(): void {
    this.setChecked(this.allChecked() ? new Set() : new Set(this.visible().map(r => r.id)));
  }

  /** Clears the selection, e.g. after a bulk action. */
  clearChecked(): void {
    this.setChecked(new Set());
  }

  private setChecked(s: Set<string>): void {
    this.checked.set(s);
    this.checkedChange.emit([...s]);
  }

  onRowKey(e: KeyboardEvent, row: T, index: number): void {
    if (e.target !== e.currentTarget) return;
    if (e.key === 'Enter' || e.key === 'F2') {
      e.preventDefault();
      this.open.emit(row);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      this.focusRow(index + (e.key === 'ArrowDown' ? 1 : -1));
    } else if (e.key === ' ' && this.selectable()) {
      e.preventDefault();
      this.toggle(row.id);
    }
  }

  private focusRow(i: number): void {
    const rows = this.body()?.nativeElement.querySelectorAll<HTMLElement>('tr');
    if (!rows?.length) return;
    rows[Math.max(0, Math.min(rows.length - 1, i))].focus();
  }
}
