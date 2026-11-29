import { ChangeDetectionStrategy, Component, effect, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink, RouterOutlet } from '@angular/router';
import { IxModule } from '@siemens/ix-angular';
import { humanize } from '../state/dr-config';
import { DrContext } from '../state/dr-context';

/**
 * The frame of every disaster recovery page of a project: it takes the project id from the URL
 * (`/disaster-recovery/:projectId/…`), loads the IT service and shows who it is. The pages
 * below read the project from `DrContext`.
 */
@Component({
  selector: 'tm-dr-shell',
  imports: [IxModule, RouterLink, RouterOutlet],
  template: `
    <div class="shell">
      @if (ctx.error(); as err) {
        <ix-message-bar type="danger" [persistent]="true" role="alert">{{ err }}
          <ix-button variant="secondary" (click)="ctx.load()">Retry</ix-button>
        </ix-message-bar>
      }
      @if (ctx.selected(); as s) {
        <div class="shell__bar" role="region" [attr.aria-label]="'IT service ' + s.name">
          <span class="typography-body-sbold">{{ s.name }}</span>
          <ix-pill variant="neutral">{{ humanize(s.criticality ?? 'tier3') }}</ix-pill>
          @if (s.owner) { <span class="typography-body-sm shell__sub">Owner: {{ s.owner }}</span> }
          <a class="typography-body-sm" routerLink="/disaster-recovery/cockpit">All IT services</a>
        </div>
      }
      <router-outlet />
    </div>
  `,
  styles: `
    .shell__bar { display: flex; align-items: center; flex-wrap: wrap; gap: var(--si-sys-sizing-spacing-x-40);
      padding: var(--si-sys-sizing-spacing-y-40) var(--si-sys-sizing-spacing-x-60);
      background: var(--si-sys-color-background-1);
      border-bottom: var(--si-sys-sizing-border-width-default) solid var(--si-sys-color-border-4); }
    .shell__sub { color: var(--si-sys-color-text-secondary); }
    a { color: var(--si-sys-color-text-accent); margin-left: auto; }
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
