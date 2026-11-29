import { ChangeDetectionStrategy, Component, effect, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink, RouterOutlet } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MessageBarComponent, StatusPillComponent } from '../../../shared/components';
import { humanize } from '../state/dr-config';
import { DrContext } from '../state/dr-context';

/**
 * The frame of every disaster recovery page of a project: it takes the project id from the URL
 * (`/disaster-recovery/:projectId/…`), loads the IT service and shows who it is. The pages
 * below read the project from `DrContext`.
 */
@Component({
  selector: 'tm-dr-shell',
  imports: [MatButtonModule, MessageBarComponent, RouterLink, RouterOutlet, StatusPillComponent],
  template: `
    <div class="shell">
      @if (ctx.error(); as err) {
        <tm-message-bar type="danger" role="alert">{{ err }}
          <button matButton="outlined" type="button" (click)="ctx.load()">Retry</button>
        </tm-message-bar>
      }
      @if (ctx.selected(); as s) {
        <div class="shell__bar" role="region" [attr.aria-label]="'IT service ' + s.name">
          <span class="tm-body-sbold">{{ s.name }}</span>
          <tm-pill variant="neutral">{{ humanize(s.criticality ?? 'tier3') }}</tm-pill>
          @if (s.owner) { <span class="tm-body-sm shell__sub">Owner: {{ s.owner }}</span> }
          <a class="tm-body-sm" routerLink="/disaster-recovery/cockpit">All IT services</a>
        </div>
      }
      <router-outlet />
    </div>
  `,
  styles: `
    .shell__bar { display: flex; align-items: center; flex-wrap: wrap; gap: var(--tm-space-40);
      padding: var(--tm-space-40) var(--tm-space-60);
      background: var(--mat-sys-surface-container-low);
      border-bottom: var(--tm-border-default) solid var(--mat-sys-outline-variant); }
    .shell__sub { color: var(--mat-sys-on-surface-variant); }
    a { color: var(--mat-sys-primary); margin-left: auto; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DrShellComponent {
  readonly ctx = inject(DrContext);
  readonly humanize = humanize;
  private readonly params = toSignal(inject(ActivatedRoute).paramMap);

  constructor() {
    effect(() => this.ctx.setProject(this.params()?.get('projectId') ?? null));
  }
}
