import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { IxModule, ModalService, ToastService } from '@siemens/ix-angular';
import { DrApi, DrItem } from '../../../core/api/dr-api';
import { errorMessage } from '../../threat-model/state/threat-model.store';
import { DrFormData, DrFormDialogComponent } from '../components/dr-form-dialog';
import { DrItemsListComponent } from '../components/dr-items-list';
import {
  BiaRow, biaMatrix, formatMinutes, RATING_LABEL, ratingVariant, serviceMtpd, suggestedMtpd, Window,
  WINDOW_LABEL, WINDOWS,
} from '../state/dr-bia';
import { KINDS, SERVICE_FIELDS } from '../state/dr-config';
import { DrContext } from '../state/dr-context';
import { ServicePickerComponent } from './service-picker';

/**
 * Business impact analysis: a matrix of business processes against outage durations, each cell the
 * worst rating of any kind of damage. A click on a cell adds a rating for that process and window.
 * The first window that reaches *high* suggests how long an outage may last (MTPD).
 */
@Component({
  selector: 'tm-dr-bia-page',
  imports: [IxModule, ServicePickerComponent, DrItemsListComponent],
  template: `
    <section class="dr" aria-labelledby="dr-title">
      <header class="dr__head">
        <div>
          <h1 id="dr-title" class="typography-h2">Business impact analysis</h1>
          <p class="typography-body-sm dr__sub">
            What an outage costs each business process, by how long it lasts. Rating 1 minor to 4 severe.
          </p>
        </div>
        <tm-dr-service-picker />
        <ix-button variant="primary" [disabled]="!ctx.selectedId()" (click)="add(null, null)">New process</ix-button>
      </header>

      @if (error(); as err) {
        <ix-message-bar type="danger" [persistent]="true">{{ err }}</ix-message-bar>
      }

      @if (ctx.selectedId() && loaded()) {
        @if (rows().length === 0) {
          <ix-empty-state header="No business processes yet"
                          description="Add the first process that needs this IT service, and rate what an outage costs it." />
        } @else {
          <table class="ix-table" aria-label="Impact by process and outage duration">
            <thead>
              <tr>
                <th scope="col">Business process</th>
                @for (w of windows; track w) { <th scope="col">{{ label[w] }}</th> }
                <th scope="col">Tolerable for</th>
              </tr>
            </thead>
            <tbody>
              @for (r of rows(); track r.process) {
                <tr>
                  <th scope="row">{{ r.process }}</th>
                  @for (w of windows; track w) {
                    <td>
                      <ix-button variant="tertiary" (click)="add(r.process, w)"
                                 [attr.aria-label]="r.process + ', ' + label[w] + ': ' + rated(r.ratings[w]) + '. Add a rating'">
                        @if (r.ratings[w]; as n) {
                          <ix-pill [variant]="rv(n)">{{ n }} {{ rating[n] }}</ix-pill>
                        } @else { – }
                      </ix-button>
                    </td>
                  }
                  <td>{{ tolerable(r) }}</td>
                </tr>
              }
            </tbody>
          </table>

          @if (mtpd(); as m) {
            <div class="dr__suggest" role="status">
              <span class="typography-body">
                The least tolerant process suffers a high impact after <b>{{ format(m) }}</b>.
                @if (service()?.mtpdMinutes === m) { That is the MTPD of the IT service. }
                @else { The MTPD of the IT service is {{ service()?.mtpdMinutes ?? 'not set' }}{{ service()?.mtpdMinutes ? ' min' : '' }}. }
              </span>
              @if (service()?.mtpdMinutes !== m) {
                <ix-button variant="secondary" [loading]="applying()" (click)="apply(m)">Use as MTPD</ix-button>
              }
            </div>
          }
        }

        <tm-dr-items-list kind="business-impacts" [serviceId]="ctx.selectedId()" (changed)="reload()" />
      }
    </section>
  `,
  styles: `
    .dr { display: flex; flex-direction: column; gap: var(--si-sys-sizing-spacing-y-60);
      padding: var(--si-sys-sizing-spacing-y-60) var(--si-sys-sizing-spacing-x-60); }
    .dr__head { display: flex; align-items: flex-end; flex-wrap: wrap; gap: var(--si-sys-sizing-spacing-x-60); }
    .dr__head > div { flex: 1; min-width: var(--si-sys-sizing-size-160); }
    .dr__sub { color: var(--si-sys-color-text-secondary); }
    .dr__suggest { display: flex; align-items: center; flex-wrap: wrap; gap: var(--si-sys-sizing-spacing-x-40); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DrBiaPageComponent {
  readonly ctx = inject(DrContext);
  private readonly api = inject(DrApi);
  private readonly modals = inject(ModalService);
  private readonly toasts = inject(ToastService);

  readonly windows = WINDOWS;
  readonly label = WINDOW_LABEL;
  readonly rating = RATING_LABEL;
  readonly format = formatMinutes;
  readonly items = signal<DrItem[]>([]);
  readonly loaded = signal(false);
  readonly error = signal<string | null>(null);
  readonly applying = signal(false);
  readonly rows = computed(() => biaMatrix(this.items()));
  readonly mtpd = computed(() => serviceMtpd(this.rows()));
  readonly service = this.ctx.selected;

  constructor() {
    void this.ctx.load();
    effect(() => {
      const id = this.ctx.selectedId();
      untracked(() => void this.reload(id));
    });
  }

  rv(n: number): 'neutral' | 'information' | 'warning' | 'danger' {
    return ratingVariant(n);
  }

  rated(n: number): string {
    return n ? `${n} ${RATING_LABEL[n]}` : 'not rated';
  }

  tolerable(r: BiaRow): string {
    const m = suggestedMtpd(r);
    return m === null ? 'beyond a week' : `up to ${formatMinutes(m)}`;
  }

  async reload(id: string | null = this.ctx.selectedId()): Promise<void> {
    this.error.set(null);
    if (!id) {
      this.items.set([]);
      return;
    }
    try {
      const items = await this.api.listItems(id, 'business-impacts');
      if (this.ctx.selectedId() !== id) return;
      this.items.set(items);
      this.loaded.set(true);
    } catch (e) {
      this.error.set(errorMessage(e));
    }
  }

  /** Adds an impact rating, prefilled for a process and outage duration when a cell was clicked. */
  async add(process: string | null, window: Window | null): Promise<void> {
    const service = this.ctx.selectedId();
    if (!service) return;
    const data: DrFormData = {
      heading: process ? `Rate ${process} after ${WINDOW_LABEL[window!]}` : 'New business process',
      action: 'Create', fields: KINDS['business-impacts'].fields,
      values: { processName: process ?? '', timeWindow: window ?? '4h', rating: '3' }, refs: {},
      save: body => this.api.createItem(service, 'business-impacts', body),
    };
    const modal = await this.modals.open<DrFormData, boolean>({
      content: DrFormDialogComponent, data, size: '480',
    });
    modal.onClose.once(async saved => {
      if (saved) await this.reload(service);
    });
  }

  async apply(minutes: number): Promise<void> {
    const s = this.ctx.selected();
    if (!s || this.applying()) return;
    this.applying.set(true);
    try {
      const input = this.clean({ ...s, mtpdMinutes: minutes });
      await this.api.updateService(s.id, s.version, input);
      await this.ctx.load();
      this.toasts.show({ message: 'MTPD updated', type: 'success' });
    } catch (e) {
      this.error.set(errorMessage(e));
    } finally {
      this.applying.set(false);
    }
  }

  private clean(input: Record<string, unknown>): never {
    const out: Record<string, unknown> = {};
    for (const f of SERVICE_FIELDS) {
      const v = input[f.key];
      if (v !== undefined && v !== null && v !== '') out[f.key] = f.type === 'number' ? Number(v) : v;
    }
    return out as never;
  }
}
