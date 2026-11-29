import { ChangeDetectionStrategy, Component, computed, effect, inject, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, NavigationEnd, Router, RouterLink, RouterOutlet } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatTabsModule } from '@angular/material/tabs';
import { filter, map } from 'rxjs';
import { MessageBarComponent, StateDotComponent, StatusPillComponent, type DotState } from '../../../shared/components';
import { ExplorerStore } from '../../explorer/state/explorer.store';
import { humanize } from '../state/dr-config';
import { DrContext } from '../state/dr-context';
import { DR_TABS, drPageOf, drTabState } from '../state/dr-menu';

/**
 * The frame of every disaster recovery page of a project: it takes the project id from the URL
 * (`/disaster-recovery/:projectId/…`), loads the IT service and shows who it is, and has the tab bar with every
 * page of the view, in the order a plan is built, as in the threat model. Each tab carries a status circle: green
 * when what the page is for exists, yellow when only part of it does. The pages below read the project from `DrContext`.
 */
@Component({
  selector: 'tm-dr-shell',
  imports: [MatButtonModule, MatTabsModule, MessageBarComponent, RouterLink, RouterOutlet, StateDotComponent,
    StatusPillComponent],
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
          <a class="tm-body-sm" routerLink="/explorer" (click)="explorer.select(null)">Explore projects</a>
        </div>
        <nav mat-tab-nav-bar class="shell__tabs" aria-label="Disaster recovery" [tabPanel]="panel">
          @for (t of tabs; track t.key) {
            <a mat-tab-link [routerLink]="['/disaster-recovery', s.id, t.key]" [active]="page() === t.key">
              @if (states()[t.key]; as st) { <tm-state-dot class="shell__dot" [state]="st" /> }
              {{ t.label }}
            </a>
          }
        </nav>
      }
      <mat-tab-nav-panel #panel>
        <router-outlet />
      </mat-tab-nav-panel>
    </div>
  `,
  styles: `
    .shell__bar { display: flex; align-items: center; flex-wrap: wrap; gap: var(--tm-space-30) var(--tm-space-40);
      padding: var(--tm-space-20) var(--tm-space-50);
      background: var(--mat-sys-surface-container-low); }
    .shell__sub { color: var(--mat-sys-on-surface-variant); }
    .shell__bar > a { color: var(--mat-sys-primary); margin-inline-start: auto; }
    .shell__tabs { background: var(--mat-sys-surface-container-low);
      border-bottom: var(--tm-border-default) solid var(--mat-sys-outline-variant); }
    .shell__dot { margin-inline-end: var(--tm-space-30); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DrShellComponent {
  readonly ctx = inject(DrContext);
  readonly explorer = inject(ExplorerStore);
  readonly humanize = humanize;
  readonly tabs = DR_TABS;
  private readonly router = inject(Router);
  private readonly params = toSignal(inject(ActivatedRoute).paramMap);
  private readonly url = toSignal(
    this.router.events.pipe(filter(e => e instanceof NavigationEnd), map(() => this.router.url)),
    { initialValue: this.router.url },
  );

  /** The page showing. */
  readonly page = computed(() => drPageOf(this.url()));

  /** Tab key → how far the page is; absent for a page with nothing to complete, and while the plan is not read. */
  readonly states = computed<Record<string, DotState>>(() => {
    const f = this.ctx.facts();
    if (!f) return {};
    const score = this.ctx.readiness()?.score ?? null;
    const out: Record<string, DotState> = {};
    for (const t of DR_TABS) {
      const s = drTabState(t.key, f, score);
      if (s) out[t.key] = s;
    }
    return out;
  });

  constructor() {
    effect(() => this.ctx.setProject(this.params()?.get('projectId') ?? null));
    // The circles follow the data: read it when the service is known and when the user moves between pages.
    effect(() => {
      this.ctx.selected();
      this.url();
      untracked(() => void this.ctx.reloadFacts(false));
    });
  }
}
