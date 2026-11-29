import {
  ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked,
} from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { IxModule, ModalService, ToastService } from '@siemens/ix-angular';
import { iconPen, iconPlay, iconPlus, iconTrashcan } from '@siemens/ix-icons/icons';
import { DrApi, DrItem, ItemKind } from '../../../core/api/dr-api';
import { ConfirmService } from '../../../core/ui/confirm';
import { errorMessage } from '../../threat-model/state/threat-model.store';
import { DrFormData, DrFormDialogComponent } from '../components/dr-form-dialog';
import { humanize, itemName, KindConfig, KINDS, Option, riskScore } from '../state/dr-config';
import { DrContext } from '../state/dr-context';
import { ServicePickerComponent } from './service-picker';

const COLUMN_LABEL: Record<string, string> = {
  rtoMinutes: 'RTO', rpoMinutes: 'RPO', category: 'Category', likelihood: 'Likelihood',
  impact: 'Impact', risk: 'Risk', decision: 'Decision', status: 'Status',
  disruptionId: 'Disruption', steps: 'Steps', testType: 'Type', result: 'Result',
  executedOn: 'Executed on', measuredRtoMinutes: 'Measured RTO', owner: 'Owner',
  dueDate: 'Due', priority: 'Priority', kind: 'Kind', targetElementId: 'Depends on element',
  targetName: 'Depends on', criticality: 'Criticality', dependencyRtoMinutes: 'Its RTO',
  hasOwnDrPlan: 'Own DR plan', timeWindow: 'After', dataCriticality: 'Data', customerImpact: 'Customers',
  strategyType: 'Type', disruptionIds: 'Disruptions', estimatedRtoMinutes: 'Est. RTO',
  estimatedRpoMinutes: 'Est. RPO', implementation: 'Implementation', escalationLevel: 'Level',
  person: 'Person', deputy: 'Deputy', contact: 'Contact', trigger: 'When', audience: 'Audience',
  channel: 'Channel', responsibleRole: 'Sent by', intervalMinutes: 'Every',
};

/**
 * One page for elements, disruptions, runbooks, DR tests and action items: the route's
 * `kind` data picks the config (`state/dr-config.ts`). It lists the items of the chosen IT
 * service and creates, changes and deletes them through the form dialog.
 */
@Component({
  selector: 'tm-dr-items-page',
  imports: [IxModule, ServicePickerComponent],
  template: `
    <section class="dr" [attr.aria-labelledby]="'dr-title'">
      <header class="dr__head">
        <div>
          <h1 id="dr-title" class="typography-h2">{{ cfg().title }}</h1>
          <p class="typography-body-sm dr__sub">{{ cfg().description }}</p>
        </div>
        <tm-dr-service-picker />
        <ix-button variant="primary" [icon]="plus" [disabled]="!ctx.selectedId()" (click)="edit(null)">
          New {{ cfg().singular }}
        </ix-button>
      </header>

      @if (error(); as err) {
        <ix-message-bar type="danger" [persistent]="true">{{ err }}</ix-message-bar>
      }
      @if (ctx.selectedId() && loaded()) {
        @if (items().length === 0) {
          <ix-empty-state [header]="'No ' + cfg().title.toLowerCase() + ' yet'"
                          [description]="'Add the first ' + cfg().singular + ' of this IT service.'" />
        } @else {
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
                      <ix-icon-button [icon]="play" variant="tertiary" size="16"
                                      [attr.aria-label]="'Declare a recovery with ' + name(i)"
                                      [disabled]="!hasSteps(i)" (click)="declare(i)" />
                    }
                    <ix-icon-button [icon]="pen" variant="tertiary" size="16"
                                    [attr.aria-label]="'Edit ' + name(i)" (click)="edit(i)" />
                    <ix-icon-button [icon]="trash" variant="danger-tertiary" size="16"
                                    [attr.aria-label]="'Delete ' + name(i)" (click)="remove(i)" />
                  </td>
                </tr>
              }
            </tbody>
          </table>
        }
      }
    </section>
  `,
  styles: `
    .dr { display: flex; flex-direction: column; gap: var(--si-sys-sizing-spacing-y-60);
      padding: var(--si-sys-sizing-spacing-y-60) var(--si-sys-sizing-spacing-x-60); }
    .dr__head { display: flex; align-items: flex-end; flex-wrap: wrap;
      gap: var(--si-sys-sizing-spacing-x-60); }
    .dr__head > div { flex: 1; min-width: var(--si-sys-sizing-size-160); }
    .dr__sub { color: var(--si-sys-color-text-secondary); }
    .dr__actions { white-space: nowrap; }
    .dr__sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DrItemsPageComponent {
  readonly ctx = inject(DrContext);
  private readonly api = inject(DrApi);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly modals = inject(ModalService);
  private readonly toasts = inject(ToastService);
  private readonly confirm = inject(ConfirmService);

  readonly plus = iconPlus;
  readonly pen = iconPen;
  readonly trash = iconTrashcan;
  readonly play = iconPlay;

  readonly cfg = computed<KindConfig>(() => KINDS[this.route.snapshot.data['kind']] ?? KINDS['elements']);
  readonly items = signal<DrItem[]>([]);
  /** Names of disruptions and elements, for `ref` cells and selects. */
  readonly refs = signal<Record<string, Option[]>>({});
  readonly loaded = signal(false);
  readonly error = signal<string | null>(null);

  constructor() {
    void this.ctx.load();
    effect(() => {
      const id = this.ctx.selectedId();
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
    if (v === undefined || v === null || v === '') return '–';
    if (column === 'steps') return Array.isArray(v) ? String(v.length) : '–';
    if (['disruptionId', 'elementId', 'targetElementId'].includes(column)) {
      return this.refs()[column]?.find(o => o.value === v)?.label ?? 'Deleted';
    }
    if (column === 'disruptionIds') return Array.isArray(v) ? String(v.length) : '–';
    if (typeof v === 'boolean') return v ? 'Yes' : 'No';
    if (typeof v === 'number') return column.endsWith('Minutes') ? `${v} min` : String(v);
    return humanize(String(v));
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
      if (this.ctx.selectedId() !== service) return;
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
    const service = this.ctx.selectedId();
    if (!service) return;
    const cfg = this.cfg();
    const values: Record<string, unknown> = item ? { ...item.data } : {};
    // Selects work on text; ratings and flags are numbers and booleans in the data.
    for (const f of cfg.fields) {
      if (item && f.type === 'select' && typeof values[f.key] === 'number') {
        values[f.key] = String(values[f.key]);
      }
      if (item && f.type === 'bool' && typeof values[f.key] === 'boolean') {
        values[f.key] = String(values[f.key]);
      }
    }
    const data: DrFormData = {
      heading: item ? `Edit ${this.name(item)}` : `New ${cfg.singular}`,
      action: item ? 'Save' : 'Create',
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
      this.toasts.show({ message: `${cfg.singular} saved`, type: 'success' });
    });
  }

  async remove(item: DrItem): Promise<void> {
    const service = this.ctx.selectedId();
    if (!service) return;
    const yes = await this.confirm.danger(`Delete ${this.name(item)}?`, `The ${this.cfg().singular} is deleted for good.`);
    if (!yes) return;
    try {
      await this.api.deleteItem(service, this.cfg().kind, item.id);
      await this.reload(service);
      this.toasts.show({ message: `${this.cfg().singular} deleted`, type: 'success' });
    } catch (e) {
      this.error.set(errorMessage(e));
    }
  }

  /** Declares a recovery from this runbook and opens it. */
  async declare(item: DrItem): Promise<void> {
    const service = this.ctx.selectedId();
    if (!service) return;
    const yes = await this.confirm.danger(
      `Declare a recovery with ${this.name(item)}?`,
      'This starts a recovery run of this IT service and records you as the one who declared it.',
      'Declare');
    if (!yes) return;
    try {
      await this.api.declareRun(service, item.id);
      await this.router.navigate(['/disaster-recovery/runs']);
    } catch (e) {
      this.error.set(errorMessage(e));
    }
  }
}
