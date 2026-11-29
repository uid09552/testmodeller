import {
  ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked,
} from '@angular/core';
import { Router } from '@angular/router';
import { IxModule, ModalService, ToastService } from '@siemens/ix-angular';
import { iconPen, iconPlay, iconPlus, iconTrashcan } from '@siemens/ix-icons/icons';
import { DrApi, DrItem, ItemKind } from '../../../core/api/dr-api';
import { ConfirmService } from '../../../core/ui/confirm';
import { errorMessage } from '../../threat-model/state/threat-model.store';
import { DrFormData, DrFormDialogComponent } from './dr-form-dialog';
import { humanize, itemName, KindConfig, KINDS, Option, riskScore, toFormValues } from '../state/dr-config';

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
@Component({
  selector: 'tm-dr-items-list',
  imports: [IxModule],
  template: `
    <div class="dr">
      <header class="dr__head">
        @if (heading()) {
          <h3 class="typography-h5">{{ cfg().title }}</h3>
        }
        <ix-button [variant]="primary() ? 'primary' : 'secondary'" [icon]="plus"
                   [disabled]="!serviceId()" (click)="edit(null)">
          Create {{ cfg().singular }}
        </ix-button>
      </header>

      @if (error(); as err) {
        <ix-message-bar type="danger" [persistent]="true" role="alert">
          {{ err }}
          <ix-button variant="secondary" (click)="retry()">Retry</ix-button>
        </ix-message-bar>
      } @else if (serviceId() && !loaded()) {
        <p class="typography-body-sm" role="status">
          <ix-spinner size="sm" aria-hidden="true" /> Loading {{ cfg().title.toLowerCase() }}…
        </p>
      }
      @if (serviceId() && loaded()) {
        @if (items().length === 0) {
          <ix-empty-state [header]="'No ' + cfg().title.toLowerCase() + ' yet'"
                          [description]="'Add the first ' + cfg().singular + ' of this IT service.'" />
        } @else {
          <div class="dr__scroll" role="region" tabindex="0" [attr.aria-label]="cfg().title + ' table'">
          <table class="ix-table ix-table-striped" [attr.aria-label]="cfg().title">
            <thead>
              <tr>
                <th scope="col">Name</th>
                @for (c of cfg().columns; track c) { <th scope="col">{{ label(c) }}</th> }
                <th scope="col"><span class="dr__sr">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              @for (i of items(); track i.id) {
                <tr>
                  <td>{{ name(i) }}</td>
                  @for (c of cfg().columns; track c) { <td>{{ cell(i, c) }}</td> }
                  <td class="dr__actions">
                    @if (cfg().kind === 'runbooks') {
                      @if (hasSteps(i)) {
                        <ix-icon-button [icon]="play" variant="tertiary" size="24"
                                        [attr.aria-label]="'Declare a recovery with ' + name(i)"
                                        (click)="declare(i)" />
                      } @else {
                        <span class="typography-body-sm dr__hint">Add steps to declare a recovery</span>
                      }
                    }
                    <ix-icon-button [icon]="pen" variant="tertiary" size="24"
                                    [attr.aria-label]="'Edit ' + name(i)" (click)="edit(i)" />
                    <ix-icon-button [icon]="trash" variant="danger-tertiary" size="24"
                                    [attr.aria-label]="'Delete ' + name(i)" (click)="remove(i)" />
                  </td>
                </tr>
              }
            </tbody>
          </table>
          </div>
        }
      }
    </div>
  `,
  styles: `
    .dr { display: flex; flex-direction: column; gap: var(--si-sys-sizing-spacing-y-40); }
    .dr__head { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap;
      gap: var(--si-sys-sizing-spacing-x-40); }
    .dr__actions { white-space: nowrap; }
    .dr__scroll { overflow-x: auto; }
    .dr__hint { color: var(--si-sys-color-text-secondary); }
    .dr__sr { position: absolute; width: var(--si-sys-sizing-size-10); height: var(--si-sys-sizing-size-10); overflow: hidden; clip-path: inset(50%); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DrItemsListComponent {
  private readonly api = inject(DrApi);
  private readonly router = inject(Router);
  private readonly modals = inject(ModalService);
  private readonly toasts = inject(ToastService);
  private readonly confirm = inject(ConfirmService);

  readonly plus = iconPlus;
  readonly pen = iconPen;
  readonly trash = iconTrashcan;
  readonly play = iconPlay;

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
  readonly items = signal<DrItem[]>([]);
  /** Names of disruptions and elements, for `ref` cells and selects. */
  readonly refs = signal<Record<string, Option[]>>({});
  readonly loaded = signal(false);
  readonly error = signal<string | null>(null);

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
      action: item ? 'Save changes' : `Create ${cfg.singular}`,
      fields: cfg.fields,
      values,
      refs: this.refs(),
      save: body => item
        ? this.api.replaceItem(service, cfg.kind, item.id, body)
        : this.api.createItem(service, cfg.kind, body),
    };
    const modal = await this.modals.open<DrFormData, boolean>({
      content: DrFormDialogComponent, data, size: cfg.kind === 'runbooks' ? '720' : '480',
    });
    modal.onClose.once(async saved => {
      if (!saved) return;
      await this.reload(service);
      this.changed.emit();
      this.toasts.show({ message: `${cfg.singular} saved`, type: 'success' });
    });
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
      this.toasts.show({ message: `${this.cfg().singular} deleted`, type: 'success' });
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
