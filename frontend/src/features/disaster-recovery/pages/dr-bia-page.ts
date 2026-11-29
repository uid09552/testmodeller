import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTableModule } from '@angular/material/table';
import { firstValueFrom } from 'rxjs';
import { ToastService } from '../../../core/ui/toast';
import { EmptyStateComponent, MessageBarComponent, StatusPillComponent } from '../../../shared/components';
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

/**
 * Business impact analysis: a matrix of business processes against outage durations, each cell the
 * worst rating of any kind of damage. A click on a cell adds a rating for that process and window.
 * The first window that reaches *high* suggests how long an outage may last (MTPD).
 */
@Component({
  selector: 'tm-dr-bia-page',
  imports: [DrItemsListComponent, EmptyStateComponent, MatButtonModule, MatProgressSpinnerModule, MatTableModule,
    MessageBarComponent, StatusPillComponent],
  template: `
    <section class="dr" aria-labelledby="dr-title">
      <header class="dr__head">
        <div>
          <h1 id="dr-title" class="tm-h2">Business impact analysis</h1>
          <p class="tm-body-sm dr__sub">
            What an outage costs each business process, by how long it lasts. Rating 1 minor to 4 severe.
          </p>
        </div>
        <button matButton="filled" type="button" [disabled]="!ctx.selectedId()" (click)="add(null, null)">New process</button>
      </header>

      @if (error(); as err) {
        <tm-message-bar type="danger">{{ err }}</tm-message-bar>
      }

      @if (ctx.selectedId() && loaded()) {
        @if (rows().length === 0) {
          <tm-empty-state header="No business processes yet" icon="account_tree"
                          description="Add the first process that needs this IT service, and rate what an outage costs it." />
        } @else {
          <div class="dr__scroll" role="region" tabindex="0" aria-label="Impact matrix">
            <table mat-table [dataSource]="rows()" aria-label="Impact by process and outage duration">
              <ng-container matColumnDef="process">
                <th mat-header-cell *matHeaderCellDef scope="col">Business process</th>
                <th mat-cell *matCellDef="let r" scope="row">{{ r.process }}</th>
              </ng-container>
              @for (w of windows; track w) {
                <ng-container [matColumnDef]="w">
                  <th mat-header-cell *matHeaderCellDef scope="col">{{ label[w] }}</th>
                  <td mat-cell *matCellDef="let r">
                    <button matButton type="button" (click)="add(r.process, w)"
                            [attr.aria-label]="r.process + ', ' + label[w] + ': ' + rated(r.ratings[w]) + '. Add a rating'">
                      @if (r.ratings[w]; as n) {
                        <tm-pill [variant]="rv(n)">{{ n }} {{ rating[n] }}</tm-pill>
                      } @else { – }
                    </button>
                  </td>
                </ng-container>
              }
              <ng-container matColumnDef="tolerable">
                <th mat-header-cell *matHeaderCellDef scope="col">Tolerable for</th>
                <td mat-cell *matCellDef="let r">{{ tolerable(r) }}</td>
              </ng-container>
              <tr mat-header-row *matHeaderRowDef="columns"></tr>
              <tr mat-row *matRowDef="let row; columns: columns"></tr>
            </table>
          </div>

          @if (mtpd(); as m) {
            <div class="dr__suggest" role="status">
              <span class="tm-body">
                The least tolerant process suffers a high impact after <b>{{ format(m) }}</b>.
                @if (service()?.mtpdMinutes === m) { That is the MTPD of the IT service. }
                @else { The MTPD of the IT service is {{ service()?.mtpdMinutes ?? 'not set' }}{{ service()?.mtpdMinutes ? ' min' : '' }}. }
              </span>
              @if (service()?.mtpdMinutes !== m) {
                <button matButton="outlined" type="button" [disabled]="applying()" [attr.aria-busy]="applying()"
                        (click)="apply(m)">
                  @if (applying()) { <mat-spinner diameter="18" aria-label="Updating" /> }
                  Use as MTPD
                </button>
              }
            </div>
          }
        }

        <tm-dr-items-list kind="business-impacts" [serviceId]="ctx.selectedId()" (changed)="reload()" />
      }
    </section>
  `,
  styles: `
    .dr { display: flex; flex-direction: column; gap: var(--tm-space-60);
      padding: var(--tm-space-60) var(--tm-space-60); }
    .dr__head { display: flex; align-items: flex-end; flex-wrap: wrap; gap: var(--tm-space-60); }
    .dr__head > div { flex: 1; min-width: var(--tm-size-160); }
    .dr__sub { color: var(--mat-sys-on-surface-variant); }
    .dr__scroll { overflow-x: auto; }
    .dr__suggest { display: flex; align-items: center; flex-wrap: wrap; gap: var(--tm-space-40); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DrBiaPageComponent {
  readonly ctx = inject(DrContext);
  private readonly api = inject(DrApi);
  private readonly dialog = inject(MatDialog);
  private readonly toasts = inject(ToastService);

  readonly windows = WINDOWS;
  readonly columns = ['process', ...WINDOWS, 'tolerable'];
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
    const ref = this.dialog.open<DrFormDialogComponent, DrFormData, boolean>(DrFormDialogComponent, {
      data, width: '30rem', maxWidth: '95vw',
    });
    if (await firstValueFrom(ref.afterClosed())) await this.reload(service);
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
