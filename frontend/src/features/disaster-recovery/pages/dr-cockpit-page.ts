import { ChangeDetectionStrategy, Component, inject, OnInit, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { IxModule } from '@siemens/ix-angular';
import { Cockpit, DrApi } from '../../../core/api/dr-api';
import { errorMessage } from '../../threat-model/state/threat-model.store';
import { humanize, scoreVariant } from '../state/dr-config';
import { ExplorerStore } from '../../explorer/state/explorer.store';

/** Readiness of every IT service of the tenant (06-ui.md → Disaster recovery → Cockpit). */
@Component({
  selector: 'tm-dr-cockpit-page',
  imports: [IxModule, RouterLink],
  template: `
    <section class="dr" aria-labelledby="dr-title">
      <header class="dr__head">
        <h1 id="dr-title" class="typography-h2">Disaster recovery cockpit</h1>
        <p class="typography-body-sm dr__sub">How ready each IT service (project) is to recover</p>
      </header>

      @if (error(); as err) {
        <ix-message-bar type="danger" [persistent]="true">{{ err }}</ix-message-bar>
      }
      @if (data(); as c) {
        @if (c.services.length === 0) {
          <ix-empty-state header="No IT services yet"
                          description="A project is an IT service: create a project, then plan its recovery below it."
                          action="Create a project" (actionClick)="createProject()" />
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
                <th scope="col">Readiness</th><th scope="col">Open gaps</th><th scope="col"><span class="dr__sr">Actions</span></th></tr>
            </thead>
            <tbody>
              @for (r of c.services; track r.serviceId) {
                <tr>
                  <td><a [routerLink]="['/disaster-recovery', r.serviceId, 'guide']">{{ r.name }}</a></td>
                  <td>{{ humanize(r.criticality) }}</td>
                  <td><ix-pill [variant]="variant(r.score)">{{ r.score }} %</ix-pill></td>
                  <td>{{ r.gapCount }}</td>
                  <td><ix-button variant="secondary" (click)="guide(r.serviceId)"
                                 [attr.aria-label]="'Open the guide for ' + r.name">Guide</ix-button></td>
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
    .dr__sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
    .dr__kpis { display: flex; flex-wrap: wrap; gap: var(--si-sys-sizing-spacing-x-60); }
    a { color: var(--si-sys-color-text-accent); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DrCockpitPageComponent implements OnInit {
  private readonly api = inject(DrApi);
  private readonly explorer = inject(ExplorerStore);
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

  guide(id: string): void {
    void this.router.navigate(['/disaster-recovery', id, 'guide']);
  }

  /** A project is an IT service: the explorer's "new project" dialog creates one. */
  createProject(): void {
    this.explorer.promptNew({ kind: 'project' });
    void this.router.navigate(['/explorer']);
  }
}
