import {
  ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked,
} from '@angular/core';
import { Router } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { firstValueFrom } from 'rxjs';
import { DrApi, DrItem, ItemKind } from '../../../core/api/dr-api';
import { ConfirmService } from '../../../core/ui/confirm';
import { ToastService } from '../../../core/ui/toast';
import { EmptyStateComponent, MessageBarComponent } from '../../../shared/components';
import { errorMessage } from '../../threat-model/state/threat-model.store';
import { DrEvidenceData, DrEvidenceDialogComponent } from './dr-evidence-dialog';
import { DrFormData, DrFormDialogComponent } from './dr-form-dialog';
import { humanize, itemName, KindConfig, KINDS, Option, riskScore, toFormValues } from '../state/dr-config';
import { MenuAction } from '../../../shared/components/context-menu/context-menu';
import { Column, EntityTableComponent } from '../../threat-model/components/entity-table/entity-table';

const COLUMN_LABEL: Record<string, string> = {
  rtoMinutes: 'RTO', rpoMinutes: 'RPO', category: 'Category', likelihood: 'Likelihood',
  impact: 'Impact', risk: 'Risk', decision: 'Decision', status: 'Status',
  disruptionId: 'Disruption', steps: 'Steps', testType: 'Type', result: 'Result',
  executedOn: 'Executed on', measuredRtoMinutes: 'Measured RTO', owner: 'Owner',
  dueDate: 'Due', priority: 'Priority', kind: 'Kind', targetElementId: 'Depends on element',
  targetName: 'Depends on', criticality: 'Criticality', dependencyRtoMinutes: 'Its RTO',
  hasOwnDrPlan: 'Own DR plan', timeWindow: 'After outage of', dataCriticality: 'Data criticality',
  customerImpact: 'Customer impact', strategyType: 'Type', disruptionIds: 'Disruptions',
  estimatedRtoMinutes: 'Estimated RTO', estimatedRpoMinutes: 'Estimated RPO', implementation: 'Implementation', escalationLevel: 'Level',
  person: 'Person', deputy: 'Deputy', contact: 'Contact', trigger: 'When', audience: 'Audience',
  channel: 'Channel', responsibleRole: 'Sent by', intervalMinutes: 'Repeats every',
};

/**
 * The items of one kind of one IT service: a table with create, edit and delete through the form
 * dialog (`state/dr-config.ts` says what the kind shows and asks). Used by the kind pages and by
 * the stages of the guide.
 */
/** Sentence case for a toast that starts with a lower-case noun ("element" → "Element"). */
const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

@Component({
  selector: 'tm-dr-items-list',
  imports: [EmptyStateComponent, EntityTableComponent, MatButtonModule, MatIconModule, MatProgressSpinnerModule, MessageBarComponent],
  template: `
    <div class="dr">
      <header class="dr__head">
        @if (heading()) {
          <h3 class="tm-h5">{{ cfg().title }}</h3>
        }
        <button type="button" [matButton]="primary() ? 'filled' : 'outlined'" [disabled]="!serviceId()" (click)="edit(null)">
          <mat-icon>add</mat-icon>Add {{ cfg().singular }}
        </button>
      </header>

      @if (error(); as err) {
        <tm-message-bar type="danger" role="alert">
          {{ err }}
          <button matButton="outlined" type="button" (click)="retry()">Retry</button>
        </tm-message-bar>
      } @else if (serviceId() && !loaded()) {
        <p class="tm-body-sm dr__loading" role="status">
          <mat-spinner diameter="16" aria-hidden="true" /> Loading {{ cfg().title.toLowerCase() }}…
        </p>
      }
      @if (serviceId() && loaded()) {
        @if (items().length === 0) {
          <tm-empty-state [header]="'No ' + cfg().title.toLowerCase() + ' yet'"
                          [description]="'Add the first ' + cfg().singular + ' of this IT service.'" />
        } @else {
          <tm-entity-table [rows]="items()" [columns]="tableColumns()" [caption]="cfg().title"
                           [actions]="rowActions" [selectable]="true" [selectionActions]="selectionActions" (open)="edit($event)"
                           [viewProjectId]="serviceId()" [viewArea]="'dr-' + kind()" />
        }
      }
    </div>
  `,
  styles: `
    .dr { display: flex; flex-direction: column; gap: var(--tm-space-40); }
    .dr__head { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap;
      gap: var(--tm-space-40); }
    .dr__loading { display: flex; align-items: center; gap: var(--tm-space-20); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DrItemsListComponent {
  private readonly api = inject(DrApi);
  private readonly router = inject(Router);
  private readonly dialog = inject(MatDialog);
  private readonly toasts = inject(ToastService);
  private readonly confirm = inject(ConfirmService);


  /** Key of the kind in `KINDS` (the path segment, e.g. `action-items`). */
  readonly kind = input.required<string>();
  readonly serviceId = input.required<string | null>();
  /** Show the kind's title above the table (off when the page has it as its own heading). */
  readonly heading = input(true);
  /** Whether *New …* is the primary button of the view; embedded lists use a secondary one. */
  readonly primary = input(false);
  /** Fires after an item was created, changed or deleted. */
  readonly changed = output<void>();

  readonly cfg = computed<KindConfig>(() => KINDS[this.kind()] ?? KINDS['elements']);
  readonly columns = computed(() => ['name', ...this.cfg().columns, 'actions']);
  readonly items = signal<DrItem[]>([]);
  /** Names of disruptions and elements, for `ref` cells and selects. */
  readonly refs = signal<Record<string, Option[]>>({});
  readonly loaded = signal(false);
  readonly error = signal<string | null>(null);

  /** The columns of the table: name first, then what the kind shows; numbers sort as numbers. */
  readonly tableColumns = computed<Column<DrItem>[]>(() => [
    { key: 'name', label: 'Name', text: i => this.name(i) },
    ...this.cfg().columns.map(c => ({
      key: c, label: this.label(c), text: (i: DrItem) => this.cell(i, c),
      sort: (i: DrItem): string | number => {
        const raw = c === 'risk' ? riskScore(i.data) : i.data[c];
        return typeof raw === 'number' ? raw : this.cell(i, c).toLowerCase();
      },
    })),
  ]);

  constructor() {
    effect(() => {
      const id = this.serviceId();
      this.kind();
      untracked(() => void this.reload(id));
    });
  }

  label(column: string): string {
    return COLUMN_LABEL[column] ?? humanize(column);
  }

  name(i: DrItem): string {
    return itemName(i.data);
  }

  hasSteps(i: DrItem): boolean {
    const s = i.data['steps'];
    return Array.isArray(s) && s.length > 0;
  }

  /** The text of a table cell: ids show the name, enums their label. */
  cell(i: DrItem, column: string): string {
    if (column === 'risk') return String(riskScore(i.data));
    const v = i.data[column];
    if (v === undefined || v === null || v === '') return 'Not set';
    if (column === 'steps') return Array.isArray(v) ? String(v.length) : '–';
    if (['disruptionId', 'elementId', 'targetElementId'].includes(column)) {
      return this.refs()[column]?.find(o => o.value === v)?.label ?? 'Deleted';
    }
    if (column === 'disruptionIds') return Array.isArray(v) ? String(v.length) : '–';
    if (typeof v === 'boolean') return v ? 'Yes' : 'No';
    if (typeof v === 'number') return column.endsWith('Minutes') ? `${v} min` : String(v);
    return humanize(String(v));
  }

  retry(): void {
    void this.reload(this.serviceId());
  }

  private async reload(service: string | null): Promise<void> {
    this.items.set([]);
    this.loaded.set(false);
    this.error.set(null);
    if (!service) return;
    const kind: ItemKind = this.cfg().kind;
    try {
      const needsRefs = this.cfg().fields.some(f => f.type === 'ref' || f.type === 'refs');
      const [items, disruptions, elements] = await Promise.all([
        this.api.listItems(service, kind),
        needsRefs ? this.api.listItems(service, 'disruptions') : Promise.resolve([]),
        needsRefs ? this.api.listItems(service, 'elements') : Promise.resolve([]),
      ]);
      if (this.serviceId() !== service) return;
      const opts = (all: DrItem[]): Option[] => all.map(d => ({ value: d.id, label: itemName(d.data) }));
      const [d, e] = [opts(disruptions), opts(elements)];
      this.refs.set({
        disruptionId: d, disruptionIds: d, elementId: e, targetElementId: e,
      });
      this.items.set(items);
      this.loaded.set(true);
    } catch (e) {
      this.error.set(errorMessage(e));
    }
  }

  async edit(item: DrItem | null): Promise<void> {
    const service = this.serviceId();
    if (!service) return;
    const cfg = this.cfg();
    const values = item ? toFormValues(cfg.fields, item.data) : {};
    const data: DrFormData = {
      heading: item ? `Edit ${this.name(item)}` : `New ${cfg.singular}`,
      action: item ? 'Save changes' : `Add ${cfg.singular}`,
      fields: cfg.fields,
      values,
      refs: this.refs(),
      save: body => item
        ? this.api.replaceItem(service, cfg.kind, item.id, body)
        : this.api.createItem(service, cfg.kind, body),
    };
    const ref = this.dialog.open<DrFormDialogComponent, DrFormData, boolean>(DrFormDialogComponent, {
      data, width: cfg.kind === 'runbooks' ? '38rem' : '26rem', maxWidth: '95vw',
    });
    const saved = await firstValueFrom(ref.afterClosed());
    if (!saved) return;
    await this.reload(service);
    this.changed.emit();
    this.toasts.show({ message: `${sentence(cfg.singular)} saved.`, type: 'success' });
  }


  /** The quick edits after *Edit* in a row's menu: declare a recovery from a runbook, delete. */
  readonly rowActions = (item: DrItem): MenuAction[] => [
    ...(this.cfg().kind === 'runbooks'
      ? [{ label: 'Declare a recovery', icon: 'play_arrow', disabled: !this.hasSteps(item), run: () => this.declare(item) }]
      : []),
    ...(this.cfg().kind === 'tests' || this.cfg().kind === 'action-items'
      ? [{ label: 'Evidence', icon: 'attach_file', run: () => this.evidence(item) }]
      : []),
    { label: 'Delete', icon: 'delete', danger: true, divider: true, run: () => this.remove(item) },
  ];

  /** The evidence files of a test or an action item. */
  evidence(item: DrItem): void {
    const service = this.serviceId();
    if (!service) return;
    const data: DrEvidenceData = {
      service, canWrite: true, title: this.name(item),
      target: { kind: this.cfg().kind === 'tests' ? 'test' : 'action_item', id: item.id },
    };
    this.dialog.open(DrEvidenceDialogComponent, { data, width: '32rem', maxWidth: '95vw' });
  }

  /** The menu of the ticked rows: delete them all after one confirmation (#172). */
  readonly selectionActions = (ids: string[]): MenuAction[] => [
    { label: `Delete ${ids.length}`, icon: 'delete', danger: true, run: () => this.removeMany(ids) },
  ];

  async removeMany(ids: string[]): Promise<void> {
    const service = this.serviceId();
    if (!service) return;
    const plural = this.cfg().title.toLowerCase();
    if (!(await this.confirm.danger(`Delete ${ids.length} ${plural}?`, `${ids.length} ${plural} are deleted for good.`))) return;
    let failed = 0;
    for (const id of ids) {
      try { await this.api.deleteItem(service, this.cfg().kind, id); } catch { failed++; }
    }
    await this.reload(service);
    this.changed.emit();
    const done = ids.length - failed;
    this.toasts.show(failed
      ? { message: `${done} of ${ids.length} ${plural} deleted, ${failed} could not be. Try again.`, type: 'warning' }
      : { message: `${done} ${plural} deleted.`, type: 'success' });
  }

  async remove(item: DrItem): Promise<void> {
    const service = this.serviceId();
    if (!service) return;
    const yes = await this.confirm.danger(`Delete ${this.name(item)}?`, `The ${this.cfg().singular} is deleted for good.`);
    if (!yes) return;
    try {
      await this.api.deleteItem(service, this.cfg().kind, item.id);
      await this.reload(service);
      this.changed.emit();
      this.toasts.show({ message: `${sentence(this.cfg().singular)} deleted.`, type: 'success' });
    } catch (e) {
      this.error.set(errorMessage(e));
    }
  }

  /** Declares a recovery from this runbook and opens it. */
  async declare(item: DrItem): Promise<void> {
    const service = this.serviceId();
    if (!service) return;
    const yes = await this.confirm.danger(
      `Declare a recovery with ${this.name(item)}?`,
      'This starts a recovery run of this IT service and records you as the one who declared it.',
      'Declare recovery');
    if (!yes) return;
    try {
      await this.api.declareRun(service, item.id);
      await this.router.navigate(['/disaster-recovery', service, 'runs']);
    } catch (e) {
      this.error.set(errorMessage(e));
    }
  }
}
