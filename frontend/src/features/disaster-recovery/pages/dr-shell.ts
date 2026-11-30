import { ChangeDetectionStrategy, Component, computed, effect, inject, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, NavigationEnd, Router, RouterLink, RouterOutlet } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { filter, map } from 'rxjs';
import {
  MessageBarComponent, nextStep, PhaseNavComponent, StatusPillComponent, toPhases, type DotState,
} from '../../../shared/components';
import { ExplorerStore } from '../../explorer/state/explorer.store';
import { humanize } from '../state/dr-config';
import { DrContext } from '../state/dr-context';
import { DR_PHASES, DR_PLAN_ICON, DR_TABS, drPageOf, drTabAttention, drTabState } from '../state/dr-menu';

/**
 * The frame of every disaster recovery page of a project: it takes the project id from the URL
 * (`/disaster-recovery/:projectId/…`), loads the IT service and shows who it is, and has the tab bar with every
 * page of the view, in the order a plan is built, as in the threat model. Each tab carries a status circle: green
 * when what the page is for exists, yellow when only part of it does. The pages below read the project from `DrContext`.
 */
@Component({
  selector: 'tm-dr-shell',
  imports: [MatButtonModule, MatIconModule, MessageBarComponent, PhaseNavComponent, RouterLink, RouterOutlet,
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
          <a class="tm-body-sm shell__explore" routerLink="/explorer" (click)="explorer.select(null)">Explore projects</a>
        </div>
        <tm-phase-nav class="shell__nav" label="Disaster recovery" storageKey="tm-dr-quick-links"
                      [phases]="phases()" [current]="page()" [standalone]="plan()">
          @if (readiness() !== null) {
            <span class="shell__readiness tm-body-sbold">Readiness
              <tm-pill [variant]="readiness()! >= 100 ? 'success' : readiness()! >= 50 ? 'caution' : 'danger'">{{ readiness() }} %</tm-pill>
            </span>
          }
          @if (next(); as n) {
            <a matButton="tonal" [routerLink]="n.link">Next: {{ n.label }}<mat-icon iconPositionEnd aria-hidden="true">chevron_right</mat-icon></a>
          }
        </tm-phase-nav>
      }
      <div class="shell__page" role="region" [attr.aria-label]="pageLabel()">
        <router-outlet />
      </div>
    </div>
  `,
  styles: `
    .shell__bar { display: flex; align-items: center; flex-wrap: wrap; gap: var(--tm-space-30) var(--tm-space-40);
      padding: var(--tm-space-20) var(--tm-space-50);
      background: var(--mat-sys-surface-container-low); }
    .shell__sub { color: var(--mat-sys-on-surface-variant); }
    .shell__explore { color: var(--mat-sys-primary); margin-inline-start: auto; }
    .shell__nav { display: block; }
    .shell__readiness { display: inline-flex; align-items: center; gap: var(--tm-space-30); }
    .shell__page { display: block; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DrShellComponent {
  readonly ctx = inject(DrContext);
  readonly explorer = inject(ExplorerStore);
  readonly humanize = humanize;
  private readonly router = inject(Router);
  private readonly params = toSignal(inject(ActivatedRoute).paramMap);
  private readonly url = toSignal(
    this.router.events.pipe(filter(e => e instanceof NavigationEnd), map(() => this.router.url)),
    { initialValue: this.router.url },
  );

  /** The page showing. */
  readonly page = computed(() => drPageOf(this.url()));

  /** The phases with the link and state of every page. */
  readonly phases = computed(() => {
    const s = this.ctx.selected();
    const f = this.ctx.facts();
    const attention: Record<string, boolean> = {};
    if (f) for (const t of DR_TABS) attention[t.key] = drTabAttention(t.key, f);
    return s ? toPhases(DR_PHASES, key => ['/disaster-recovery', s.id, key], this.states(), attention) : [];
  });
  /** Plan: the overall result, its own item in the bar. */
  readonly plan = computed(() => {
    const s = this.ctx.selected();
    return s ? { key: 'plan', label: 'Plan', icon: DR_PLAN_ICON, link: ['/disaster-recovery', s.id, 'plan'],
      state: this.states()['plan'] ?? null } : null;
  });
  readonly next = computed(() => nextStep(this.phases()));
  readonly readiness = computed(() => this.ctx.readiness()?.score ?? null);
  readonly pageLabel = computed(() => DR_TABS.find(t => t.key === this.page())?.label ?? 'Disaster recovery');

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
