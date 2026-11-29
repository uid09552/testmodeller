import { ChangeDetectionStrategy, Component, effect, inject, signal, untracked } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTableModule } from '@angular/material/table';
import { ToastService } from '../../../core/ui/toast';
import { MessageBarComponent, StatusPillComponent } from '../../../shared/components';
import {
  DependencyAnalysis, DrApi, DrItem, Requirement, StrategyCheck, Template,
} from '../../../core/api/dr-api';
import { errorMessage } from '../../threat-model/state/threat-model.store';
import { humanize, itemName } from '../state/dr-config';
import { DrContext } from '../state/dr-context';

const STATUS: Record<string, { variant: 'success' | 'warning' | 'danger' | 'neutral'; text: string }> = {
  met: { variant: 'success', text: 'Met' },
  partial: { variant: 'warning', text: 'Partly met' },
  open: { variant: 'danger', text: 'Open' },
  meets: { variant: 'success', text: 'Meets the objective' },
  gap: { variant: 'danger', text: 'Gap' },
  no_objective: { variant: 'neutral', text: 'Nothing to compare' },
};

/**
 * What the data of an IT service says: restore order and single points of failure, whether
 * each strategy reaches the objective, how far the plan meets NIST SP 800-34 and BSI 200-4, and
 * disruptions from the catalog that the service does not have yet.
 */
@Component({
  selector: 'tm-dr-analysis-page',
  imports: [MatButtonModule, MatProgressSpinnerModule, MatTableModule, MessageBarComponent, StatusPillComponent],
  template: `
    <section class="dr" aria-labelledby="dr-title">
      <header class="dr__head">
        <div>
          <h1 id="dr-title" class="tm-h2">Analysis</h1>
          <p class="tm-body-sm dr__sub">
            Computed from the data of the IT service; nothing here is entered.
          </p>
        </div>
      </header>

      @if (error(); as err) {
        <tm-message-bar type="danger">{{ err }}</tm-message-bar>
      }
      @if (ctx.selectedId() && loaded()) {
        <section aria-labelledby="dr-deps">
          <h2 id="dr-deps" class="tm-h4">Dependencies</h2>
          @if (deps(); as d) {
            @if (d.restoreOrder.length) {
              <p class="tm-body">
                Restore order: {{ names(d.restoreOrder) }}
              </p>
            } @else {
              <p class="tm-body">No elements yet.</p>
            }
            @if (d.cyclic.length) {
              <tm-message-bar type="warning">
                These elements depend on each other in a circle, so no order exists: {{ names(d.cyclic) }}.
              </tm-message-bar>
            }
            @for (s of d.singlePointsOfFailure; track s.target) {
              <p class="tm-body">
                <tm-pill variant="danger">Single point of failure</tm-pill>
                {{ s.target }}:
                {{ s.reason === 'shared_critical_dependency'
                    ? 'several elements depend on it critically'
                    : 'it is outside the service and has no DR plan of its own' }}
              </p>
            }
            @for (c of d.rtoConflicts; track c.dependencyId) {
              <p class="tm-body">
                <tm-pill variant="warning">RTO conflict</tm-pill>
                {{ names([c.elementId]) }} needs {{ c.elementRtoMinutes }} min, but a dependency takes
                {{ c.dependencyRtoMinutes }} min.
              </p>
            }
          }
        </section>

        <section aria-labelledby="dr-strat">
          <h2 id="dr-strat" class="tm-h4">Strategies against the objectives</h2>
          @for (c of checks(); track c.strategyId) {
            <p class="tm-body">
              <tm-pill [variant]="status(c.status).variant">{{ status(c.status).text }}</tm-pill>
              {{ strategyName(c.strategyId) }}
              @if (c.rtoGapMinutes !== undefined && c.rtoGapMinutes > 0) { : {{ c.rtoGapMinutes }} min too slow }
              @if (c.rpoGapMinutes !== undefined && c.rpoGapMinutes > 0) { , {{ c.rpoGapMinutes }} min too much data loss }
            </p>
          } @empty {
            <p class="tm-body">No strategies yet.</p>
          }
        </section>

        <section aria-labelledby="dr-comp">
          <h2 id="dr-comp" class="tm-h4">Standards</h2>
          <table mat-table [dataSource]="requirements()" aria-label="Requirements of the standards">
            <ng-container matColumnDef="standard">
              <th mat-header-cell *matHeaderCellDef scope="col">Standard</th>
              <td mat-cell *matCellDef="let r">{{ r.standard }}</td>
            </ng-container>
            <ng-container matColumnDef="reference">
              <th mat-header-cell *matHeaderCellDef scope="col">Reference</th>
              <td mat-cell *matCellDef="let r">{{ r.reference }}</td>
            </ng-container>
            <ng-container matColumnDef="title">
              <th mat-header-cell *matHeaderCellDef scope="col">Requirement</th>
              <td mat-cell *matCellDef="let r">{{ r.title }}</td>
            </ng-container>
            <ng-container matColumnDef="status">
              <th mat-header-cell *matHeaderCellDef scope="col">Status</th>
              <td mat-cell *matCellDef="let r"><tm-pill [variant]="status(r.status).variant">{{ status(r.status).text }}</tm-pill></td>
            </ng-container>
            <ng-container matColumnDef="hint">
              <th mat-header-cell *matHeaderCellDef scope="col">Work on it in</th>
              <td mat-cell *matCellDef="let r">{{ r.hint }}</td>
            </ng-container>
            <tr mat-header-row *matHeaderRowDef="columns"></tr>
            <tr mat-row *matRowDef="let row; columns: columns"></tr>
          </table>
          <p class="tm-body-sm dr__sub">
            A summary for planning, not a certification: check the standards before claiming compliance.
          </p>
        </section>

        <section aria-labelledby="dr-sug">
          <h2 id="dr-sug" class="tm-h4">Disruptions from the catalog</h2>
          @for (t of suggestions(); track t.id) {
            <div class="dr__row">
              <div>
                <span class="tm-body-sbold">{{ t.name }}</span>
                <span class="tm-body-sm"> ({{ humanize(t.category) }})</span>
                <p class="tm-body-sm">{{ t.description }}</p>
              </div>
              <button matButton="outlined" type="button" [disabled]="adding() !== null"
                      [attr.aria-busy]="adding() === t.id" (click)="add(t)" [attr.aria-label]="'Add ' + t.name">
                @if (adding() === t.id) { <mat-spinner diameter="18" aria-hidden="true" /> }
                Add
              </button>
            </div>
          } @empty {
            <p class="tm-body">Every catalog disruption is already in this IT service.</p>
          }
        </section>
      }
    </section>
  `,
  styles: `
    .dr { display: flex; flex-direction: column; gap: var(--tm-space-60);
      padding: var(--tm-space-60) var(--tm-space-60); }
    .dr__head { display: flex; align-items: flex-end; flex-wrap: wrap; gap: var(--tm-space-60); }
    .dr__head > div { flex: 1; min-width: var(--tm-size-160); }
    .dr__sub { color: var(--mat-sys-on-surface-variant); }
    section > h2 { margin-bottom: var(--tm-space-40); }
    section p { margin-block: var(--tm-space-20); }
    .dr__row { display: flex; align-items: center; justify-content: space-between;
      gap: var(--tm-space-40);
      padding-block: var(--tm-space-20);
      border-bottom: var(--tm-border-default) solid var(--mat-sys-outline-variant); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DrAnalysisPageComponent {
  readonly ctx = inject(DrContext);
  private readonly api = inject(DrApi);
  private readonly toasts = inject(ToastService);

  readonly humanize = humanize;
  readonly columns = ['standard', 'reference', 'title', 'status', 'hint'];
  readonly deps = signal<DependencyAnalysis | null>(null);
  readonly checks = signal<StrategyCheck[]>([]);
  readonly requirements = signal<Requirement[]>([]);
  readonly suggestions = signal<Template[]>([]);
  readonly loaded = signal(false);
  readonly error = signal<string | null>(null);
  readonly adding = signal<string | null>(null);
  private elementNames = new Map<string, string>();
  private strategyNames = new Map<string, string>();

  constructor() {
    effect(() => {
      const id = this.ctx.selectedId();
      untracked(() => void this.reload(id));
    });
  }

  status(key: string): { variant: 'success' | 'warning' | 'danger' | 'neutral'; text: string } {
    return STATUS[key] ?? STATUS['open'];
  }

  names(ids: string[]): string {
    return ids.map(i => this.elementNames.get(i) ?? 'deleted element').join(' → ');
  }

  strategyName(id: string): string {
    return this.strategyNames.get(id) ?? 'deleted strategy';
  }

  private async reload(service: string | null): Promise<void> {
    this.loaded.set(false);
    this.error.set(null);
    if (!service) return;
    try {
      const [deps, checks, req, sug, elements, strategies] = await Promise.all([
        this.api.dependencyAnalysis(service), this.api.strategyCheck(service),
        this.api.compliance(service), this.api.suggestions(service),
        this.api.listItems(service, 'elements'), this.api.listItems(service, 'strategies'),
      ]);
      if (this.ctx.selectedId() !== service) return;
      this.elementNames = new Map(elements.map((e: DrItem) => [e.id, itemName(e.data)]));
      this.strategyNames = new Map(strategies.map((e: DrItem) => [e.id, itemName(e.data)]));
      this.deps.set(deps);
      this.checks.set(checks);
      this.requirements.set(req);
      this.suggestions.set(sug);
      this.loaded.set(true);
    } catch (e) {
      this.error.set(errorMessage(e));
    }
  }

  /** Adds a catalog entry as an undecided disruption; it still has to be assessed. */
  async add(t: Template): Promise<void> {
    const service = this.ctx.selectedId();
    if (!service || this.adding()) return;
    this.adding.set(t.id);
    try {
      await this.api.createItem(service, 'disruptions', {
        name: t.name, description: t.description, category: t.category,
      });
      this.toasts.show({ message: `${t.name} added; assess it under Disruptions`, type: 'success' });
      await this.reload(service);
    } catch (e) {
      this.error.set(errorMessage(e));
    } finally {
      this.adding.set(null);
    }
  }
}
