import { ChangeDetectionStrategy, Component, effect, inject, signal, untracked } from '@angular/core';
import { IxModule, ToastService } from '@siemens/ix-angular';
import {
  DependencyAnalysis, DrApi, DrItem, Requirement, StrategyCheck, Template,
} from '../../../core/api/dr-api';
import { errorMessage } from '../../threat-model/state/threat-model.store';
import { humanize, itemName } from '../state/dr-config';
import { DrContext } from '../state/dr-context';
import { ServicePickerComponent } from './service-picker';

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
  imports: [IxModule, ServicePickerComponent],
  template: `
    <section class="dr" aria-labelledby="dr-title">
      <header class="dr__head">
        <div>
          <h1 id="dr-title" class="typography-h2">Analysis</h1>
          <p class="typography-body-sm dr__sub">
            Computed from the data of the IT service; nothing here is entered.
          </p>
        </div>
        <tm-dr-service-picker />
      </header>

      @if (error(); as err) {
        <ix-message-bar type="danger" [persistent]="true">{{ err }}</ix-message-bar>
      }
      @if (ctx.selectedId() && loaded()) {
        <section aria-labelledby="dr-deps">
          <h2 id="dr-deps" class="typography-h4">Dependencies</h2>
          @if (deps(); as d) {
            @if (d.restoreOrder.length) {
              <p class="typography-body">
                Restore order: {{ names(d.restoreOrder) }}
              </p>
            } @else {
              <p class="typography-body">No elements yet.</p>
            }
            @if (d.cyclic.length) {
              <ix-message-bar type="warning" [persistent]="true">
                These elements depend on each other in a circle, so no order exists: {{ names(d.cyclic) }}.
              </ix-message-bar>
            }
            @for (s of d.singlePointsOfFailure; track s.target) {
              <p class="typography-body">
                <ix-pill variant="danger">Single point of failure</ix-pill>
                {{ s.target }}:
                {{ s.reason === 'shared_critical_dependency'
                    ? 'several elements depend on it critically'
                    : 'it is outside the service and has no DR plan of its own' }}
              </p>
            }
            @for (c of d.rtoConflicts; track c.dependencyId) {
              <p class="typography-body">
                <ix-pill variant="warning">RTO conflict</ix-pill>
                {{ names([c.elementId]) }} needs {{ c.elementRtoMinutes }} min, but a dependency takes
                {{ c.dependencyRtoMinutes }} min.
              </p>
            }
          }
        </section>

        <section aria-labelledby="dr-strat">
          <h2 id="dr-strat" class="typography-h4">Strategies against the objectives</h2>
          @for (c of checks(); track c.strategyId) {
            <p class="typography-body">
              <ix-pill [variant]="status(c.status).variant">{{ status(c.status).text }}</ix-pill>
              {{ strategyName(c.strategyId) }}
              @if (c.rtoGapMinutes !== undefined && c.rtoGapMinutes > 0) { : {{ c.rtoGapMinutes }} min too slow }
              @if (c.rpoGapMinutes !== undefined && c.rpoGapMinutes > 0) { , {{ c.rpoGapMinutes }} min too much data loss }
            </p>
          } @empty {
            <p class="typography-body">No strategies yet.</p>
          }
        </section>

        <section aria-labelledby="dr-comp">
          <h2 id="dr-comp" class="typography-h4">Standards</h2>
          <table class="ix-table ix-table-striped" aria-label="Requirements of the standards">
            <thead>
              <tr><th scope="col">Standard</th><th scope="col">Reference</th>
                <th scope="col">Requirement</th><th scope="col">Status</th><th scope="col">Work on it in</th></tr>
            </thead>
            <tbody>
              @for (r of requirements(); track r.standard + r.reference) {
                <tr>
                  <td>{{ r.standard }}</td><td>{{ r.reference }}</td><td>{{ r.title }}</td>
                  <td><ix-pill [variant]="status(r.status).variant">{{ status(r.status).text }}</ix-pill></td>
                  <td>{{ r.hint }}</td>
                </tr>
              }
            </tbody>
          </table>
          <p class="typography-body-sm dr__sub">
            A summary for planning, not a certification: check the standards before claiming compliance.
          </p>
        </section>

        <section aria-labelledby="dr-sug">
          <h2 id="dr-sug" class="typography-h4">Disruptions from the catalog</h2>
          @for (t of suggestions(); track t.id) {
            <div class="dr__row">
              <div>
                <span class="typography-body-sbold">{{ t.name }}</span>
                <span class="typography-body-sm"> ({{ humanize(t.category) }})</span>
                <p class="typography-body-sm">{{ t.description }}</p>
              </div>
              <ix-button variant="secondary" [disabled]="adding() !== null" [loading]="adding() === t.id"
                         (click)="add(t)" [attr.aria-label]="'Add ' + t.name">Add</ix-button>
            </div>
          } @empty {
            <p class="typography-body">Every catalog disruption is already in this IT service.</p>
          }
        </section>
      }
    </section>
  `,
  styles: `
    .dr { display: flex; flex-direction: column; gap: var(--si-sys-sizing-spacing-y-60);
      padding: var(--si-sys-sizing-spacing-y-60) var(--si-sys-sizing-spacing-x-60); }
    .dr__head { display: flex; align-items: flex-end; flex-wrap: wrap; gap: var(--si-sys-sizing-spacing-x-60); }
    .dr__head > div { flex: 1; min-width: var(--si-sys-sizing-size-160); }
    .dr__sub { color: var(--si-sys-color-text-secondary); }
    section > h2 { margin-bottom: var(--si-sys-sizing-spacing-y-40); }
    section p { margin-block: var(--si-sys-sizing-spacing-y-20); }
    .dr__row { display: flex; align-items: center; justify-content: space-between;
      gap: var(--si-sys-sizing-spacing-x-40);
      padding-block: var(--si-sys-sizing-spacing-y-20);
      border-bottom: var(--si-sys-sizing-border-width-default) solid var(--si-sys-color-border-4); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DrAnalysisPageComponent {
  readonly ctx = inject(DrContext);
  private readonly api = inject(DrApi);
  private readonly toasts = inject(ToastService);

  readonly humanize = humanize;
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
    void this.ctx.load();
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
