import { ChangeDetectionStrategy, Component, inject, OnInit, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { IxModule } from '@siemens/ix-angular';
import { Cockpit, DrApi } from '../../../core/api/dr-api';
import { errorMessage } from '../../threat-model/state/threat-model.store';
import { humanize, scoreVariant } from '../state/dr-config';
import { DrContext } from '../state/dr-context';

/** Readiness of every IT service of the tenant (06-ui.md → Disaster recovery → Cockpit). */
@Component({
  selector: 'tm-dr-cockpit-page',
  imports: [IxModule, RouterLink],
  template: `
    <section class="dr" aria-labelledby="dr-title">
      <header class="dr__head">
        <h1 id="dr-title" class="typography-h2">Disaster recovery cockpit</h1>
        <p class="typography-body-sm dr__sub">How ready each IT service is to recover</p>
      </header>

      @if (error(); as err) {
        <ix-message-bar type="danger" [persistent]="true">{{ err }}</ix-message-bar>
      }
      @if (data(); as c) {
        @if (c.services.length === 0) {
          <ix-empty-state header="No IT services yet"
                          description="Create an IT service to plan its recovery." action="Create an IT service"
                          (actionClick)="goServices()" />
        } @else {
          <div class="dr__kpis" role="group" aria-label="Summary">
            <ix-kpi label="Average readiness" [value]="c.averageScore" unit="%"
                    [state]="state(c.averageScore)"
                    [attr.aria-label]="'Average readiness ' + c.averageScore + ' percent'" />
            <ix-kpi label="IT services" [value]="c.services.length" />
          </div>
          <table class="ix-table ix-table-striped" aria-label="Readiness per IT service">
            <thead>
              <tr><th scope="col">IT service</th><th scope="col">Criticality</th>
                <th scope="col">Readiness</th><th scope="col">Open gaps</th></tr>
            </thead>
            <tbody>
              @for (r of c.services; track r.serviceId) {
                <tr>
                  <td><a routerLink="/disaster-recovery/services" (click)="open(r.serviceId)">{{ r.name }}</a></td>
                  <td>{{ humanize(r.criticality) }}</td>
                  <td><ix-pill [variant]="variant(r.score)">{{ r.score }} %</ix-pill></td>
                  <td>{{ r.gapCount }}</td>
                </tr>
              }
            </tbody>
          </table>
        }
      } @else if (!error()) {
        <p class="typography-body-sm" role="status"><ix-spinner size="sm" aria-hidden="true" /> Loading…</p>
      }
    </section>
  `,
  styles: `
    .dr { display: flex; flex-direction: column; gap: var(--si-sys-sizing-spacing-y-60);
      padding: var(--si-sys-sizing-spacing-y-60) var(--si-sys-sizing-spacing-x-60); }
    .dr__sub { color: var(--si-sys-color-text-secondary); }
    .dr__kpis { display: flex; flex-wrap: wrap; gap: var(--si-sys-sizing-spacing-x-60); }
    a { color: var(--si-sys-color-text-accent); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DrCockpitPageComponent implements OnInit {
  private readonly api = inject(DrApi);
  private readonly ctx = inject(DrContext);
  private readonly router = inject(Router);

  readonly data = signal<Cockpit | null>(null);
  readonly error = signal<string | null>(null);
  readonly humanize = humanize;
  readonly variant = scoreVariant;

  async ngOnInit(): Promise<void> {
    try {
      this.data.set(await this.api.cockpit());
    } catch (e) {
      this.error.set(errorMessage(e));
    }
  }

  state(score: number): 'success' | 'warning' | 'danger' {
    return scoreVariant(score);
  }

  open(id: string): void {
    this.ctx.select(id);
  }

  goServices(): void {
    void this.router.navigate(['/disaster-recovery/services']);
  }
}
