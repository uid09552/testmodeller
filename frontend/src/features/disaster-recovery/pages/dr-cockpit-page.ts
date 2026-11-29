import { ChangeDetectionStrategy, Component, inject, OnInit, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTableModule } from '@angular/material/table';
import { EmptyStateComponent, KpiComponent, MessageBarComponent, StatusPillComponent } from '../../../shared/components';
import { Cockpit, DrApi } from '../../../core/api/dr-api';
import { errorMessage } from '../../threat-model/state/threat-model.store';
import { humanize, scoreVariant } from '../state/dr-config';
import { ExplorerStore } from '../../explorer/state/explorer.store';

/** Readiness of every IT service of the tenant (06-ui.md → Disaster recovery → Cockpit). */
@Component({
  selector: 'tm-dr-cockpit-page',
  imports: [EmptyStateComponent, KpiComponent, MatButtonModule, MatProgressSpinnerModule, MatTableModule,
    MessageBarComponent, RouterLink, StatusPillComponent],
  template: `
    <section class="dr" aria-labelledby="dr-title">
      <header class="dr__head">
        <h1 id="dr-title" class="tm-h2">Disaster recovery cockpit</h1>
        <p class="tm-body-sm dr__sub">How ready each IT service (project) is to recover</p>
      </header>

      @if (error(); as err) {
        <tm-message-bar type="danger">{{ err }}</tm-message-bar>
      }
      @if (data(); as c) {
        @if (c.services.length === 0) {
          <tm-empty-state header="No IT services yet" icon="dns"
                          description="A project is an IT service: create a project, then plan its recovery below it.">
            <button matButton="filled" type="button" (click)="createProject()">Create a project</button>
          </tm-empty-state>
        } @else {
          <div class="dr__kpis" role="group" aria-label="Summary">
            <tm-kpi label="Average readiness" [value]="c.averageScore" unit="%"
                    [state]="state(c.averageScore)"
                    [attr.aria-label]="'Average readiness ' + c.averageScore + ' percent'" />
            <tm-kpi label="IT services" [value]="c.services.length" />
          </div>
          <table mat-table [dataSource]="c.services" aria-label="Readiness per IT service">
            <ng-container matColumnDef="name">
              <th mat-header-cell *matHeaderCellDef scope="col">IT service</th>
              <td mat-cell *matCellDef="let r"><a [routerLink]="['/disaster-recovery', r.serviceId, 'guide']">{{ r.name }}</a></td>
            </ng-container>
            <ng-container matColumnDef="criticality">
              <th mat-header-cell *matHeaderCellDef scope="col">Criticality</th>
              <td mat-cell *matCellDef="let r">{{ humanize(r.criticality) }}</td>
            </ng-container>
            <ng-container matColumnDef="score">
              <th mat-header-cell *matHeaderCellDef scope="col">Readiness</th>
              <td mat-cell *matCellDef="let r"><tm-pill [variant]="variant(r.score)">{{ r.score }} %</tm-pill></td>
            </ng-container>
            <ng-container matColumnDef="gaps">
              <th mat-header-cell *matHeaderCellDef scope="col">Open gaps</th>
              <td mat-cell *matCellDef="let r">{{ r.gapCount }}</td>
            </ng-container>
            <ng-container matColumnDef="actions">
              <th mat-header-cell *matHeaderCellDef scope="col"><span class="dr__sr">Actions</span></th>
              <td mat-cell *matCellDef="let r">
                <button matButton="outlined" type="button" (click)="guide(r.serviceId)"
                        [attr.aria-label]="'Open the guide for ' + r.name">Guide</button>
              </td>
            </ng-container>
            <tr mat-header-row *matHeaderRowDef="columns"></tr>
            <tr mat-row *matRowDef="let row; columns: columns"></tr>
          </table>
        }
      } @else if (!error()) {
        <p class="tm-body-sm dr__loading" role="status"><mat-spinner diameter="18" aria-hidden="true" /> Loading…</p>
      }
    </section>
  `,
  styles: `
    .dr { display: flex; flex-direction: column; gap: var(--tm-space-60);
      padding: var(--tm-space-60) var(--tm-space-60); }
    .dr__sub { color: var(--mat-sys-on-surface-variant); }
    .dr__sr { position: absolute; width: var(--tm-space-10); height: var(--tm-space-10); overflow: hidden; clip-path: inset(50%); }
    .dr__loading { display: flex; align-items: center; gap: var(--tm-space-20); }
    .dr__kpis { display: flex; flex-wrap: wrap; gap: var(--tm-space-60); }
    a { color: var(--mat-sys-primary); }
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
  readonly columns = ['name', 'criticality', 'score', 'gaps', 'actions'];
  readonly variant = scoreVariant;

  async ngOnInit(): Promise<void> {
    try {
      this.data.set(await this.api.cockpit());
    } catch (e) {
      this.error.set(errorMessage(e));
    }
  }

  state(score: number): 'neutral' | 'warning' | 'alarm' {
    const v = scoreVariant(score);
    return v === 'danger' ? 'alarm' : v === 'warning' ? 'warning' : 'neutral';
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
