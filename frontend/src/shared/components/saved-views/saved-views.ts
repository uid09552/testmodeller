import { ChangeDetectionStrategy, Component, effect, inject, input, output, signal, untracked } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDividerModule } from '@angular/material/divider';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { ApiError } from '../../../core/api/api-error';
import { OrgApi, SavedView } from '../../../core/api/org-api';
import { ConfirmService } from '../../../core/ui/confirm';
import { ToastService } from '../../../core/ui/toast';

/** The same JSON with keys in order, so two states compare equal whatever order they were built in. */
export function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const o = value as Record<string, unknown>;
    return `{${Object.keys(o).sort().filter(k => o[k] !== undefined).map(k => `${JSON.stringify(k)}:${stableJson(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/**
 * Saved views of a list (ADR 0075): a menu to apply a view of the project, save the list's current state as a new view,
 * and update, rename or delete a view. Views are stored on the server and shared with the tenant; applying one only
 * emits its state for the page to set (it changes no data). The page decides what a state holds.
 */
@Component({
  selector: 'tm-saved-views',
  imports: [MatButtonModule, MatDividerModule, MatIconModule, MatMenuModule],
  template: `
    <button matButton type="button" class="sv__button" [matMenuTriggerFor]="menu" aria-haspopup="menu"
            [disabled]="!projectId()" [attr.aria-label]="'Saved views of ' + label()">
      <mat-icon aria-hidden="true">bookmarks</mat-icon>
      {{ activeName() ?? 'Views' }}
    </button>
    <mat-menu #menu="matMenu" [attr.aria-label]="'Saved views of ' + label()">
      <button mat-menu-item type="button" (click)="save()">
        <mat-icon aria-hidden="true">bookmark_add</mat-icon>Save current view…
      </button>
      @if (views().length === 0) {
        <p class="sv__empty tm-body-sm" role="status">{{ error() ?? 'No saved views yet.' }}</p>
      } @else {
        <mat-divider />
        @for (v of views(); track v.id) {
          <button mat-menu-item type="button" role="menuitemradio" [attr.aria-checked]="isActive(v)" (click)="applyView(v)">
            <mat-icon aria-hidden="true">{{ isActive(v) ? 'check' : '' }}</mat-icon>{{ v.name }}
          </button>
        }
        <mat-divider />
        <button mat-menu-item type="button" [matMenuTriggerFor]="update"><mat-icon aria-hidden="true">sync</mat-icon>Update view with current…</button>
        <button mat-menu-item type="button" [matMenuTriggerFor]="rename"><mat-icon aria-hidden="true">edit</mat-icon>Rename view…</button>
        <button mat-menu-item type="button" [matMenuTriggerFor]="remove"><mat-icon aria-hidden="true">delete</mat-icon>Delete view…</button>
      }
    </mat-menu>
    <mat-menu #update="matMenu" aria-label="Update a view with the current filters">
      @for (v of views(); track v.id) {
        <button mat-menu-item type="button" (click)="updateView(v)">{{ v.name }}</button>
      }
    </mat-menu>
    <mat-menu #rename="matMenu" aria-label="Rename a view">
      @for (v of views(); track v.id) {
        <button mat-menu-item type="button" (click)="renameView(v)">{{ v.name }}</button>
      }
    </mat-menu>
    <mat-menu #remove="matMenu" aria-label="Delete a view">
      @for (v of views(); track v.id) {
        <button mat-menu-item type="button" (click)="deleteView(v)">{{ v.name }}</button>
      }
    </mat-menu>
  `,
  styles: `
    .sv__empty { margin: 0; padding: var(--tm-space-30) var(--tm-space-50); color: var(--mat-sys-on-surface-variant); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SavedViewsComponent {
  private readonly api = inject(OrgApi);
  private readonly confirm = inject(ConfirmService);
  private readonly toasts = inject(ToastService);

  /** The project the views belong to; none disables the menu. */
  readonly projectId = input.required<string | null>();
  /** The list, for example `threats`, `test-cases`, `dr-elements`. */
  readonly area = input.required<string>();
  /** What the list shows now, as the page would save it. */
  readonly current = input.required<Record<string, unknown>>();
  /** Words for the screen reader, for example "threats". */
  readonly label = input('this list');
  /** A view was chosen: set the list to this state. */
  readonly apply = output<Record<string, unknown>>();

  readonly views = signal<SavedView[]>([]);
  readonly error = signal<string | null>(null);

  constructor() {
    effect(() => {
      const id = this.projectId();
      const area = this.area();
      untracked(() => void this.load(id, area));
    });
  }

  isActive(v: SavedView): boolean {
    return stableJson(v.state) === stableJson(this.current());
  }

  /** The name of the view the list shows right now, if it is one. */
  activeName(): string | null {
    return this.views().find(v => this.isActive(v))?.name ?? null;
  }

  private async load(projectId: string | null, area: string): Promise<void> {
    if (!projectId) { this.views.set([]); return; }
    try {
      this.views.set(await this.api.listViews(projectId, area));
      this.error.set(null);
    } catch {
      this.views.set([]);
      this.error.set('Views could not be loaded.');
    }
  }

  applyView(v: SavedView): void {
    this.apply.emit(v.state as Record<string, unknown>);
  }

  async save(): Promise<void> {
    const project = this.projectId();
    if (!project) return;
    const name = await this.confirm.text('Save current view',
      'The filters, grouping and sort as they are now, for everyone in your organisation who opens this project.',
      'Save view', 'Name', 60);
    if (!name) return;
    await this.run(async () => {
      const v = await this.api.createView(project, this.area(), name, this.current());
      this.views.update(all => [...all, v].sort((a, b) => a.name.localeCompare(b.name)));
      this.toasts.show({ type: 'success', message: `View ${name} saved.` });
    }, 'saved');
  }

  async updateView(v: SavedView): Promise<void> {
    const project = this.projectId();
    if (!project) return;
    await this.run(async () => {
      const saved = await this.api.updateView(project, v.id, v.name, this.current());
      this.views.update(all => all.map(x => (x.id === v.id ? saved : x)));
      this.toasts.show({ type: 'success', message: `View ${v.name} now has the current filters.` });
    }, 'updated');
  }

  async renameView(v: SavedView): Promise<void> {
    const project = this.projectId();
    if (!project) return;
    const name = await this.confirm.text('Rename view', `New name for ${v.name}.`, 'Rename', 'Name', 60);
    if (!name || name === v.name) return;
    await this.run(async () => {
      const saved = await this.api.updateView(project, v.id, name);
      this.views.update(all => all.map(x => (x.id === v.id ? saved : x)).sort((a, b) => a.name.localeCompare(b.name)));
      this.toasts.show({ type: 'success', message: `View renamed to ${name}.` });
    }, 'renamed');
  }

  async deleteView(v: SavedView): Promise<void> {
    const project = this.projectId();
    if (!project) return;
    if (!(await this.confirm.danger(`Delete view ${v.name}?`,
      'It is deleted for everyone in your organisation. The lists and their data stay as they are.'))) return;
    await this.run(async () => {
      await this.api.deleteView(project, v.id);
      this.views.update(all => all.filter(x => x.id !== v.id));
      this.toasts.show({ type: 'success', message: `View ${v.name} deleted.` });
    }, 'deleted');
  }

  private async run(action: () => Promise<void>, verb: string): Promise<void> {
    try {
      await action();
    } catch (e) {
      const why = e instanceof ApiError && e.status === 409 ? ` ${e.message}.` : ' Try again.';
      this.toasts.show({ type: 'error', message: `The view could not be ${verb}.${why}` });
      await this.load(this.projectId(), this.area());
    }
  }
}
