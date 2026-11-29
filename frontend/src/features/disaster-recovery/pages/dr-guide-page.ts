import {
  ChangeDetectionStrategy, Component, computed, effect, ElementRef, inject, signal, untracked, viewChild,
} from '@angular/core';
import { Title } from '@angular/platform-browser';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatListModule } from '@angular/material/list';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { firstValueFrom } from 'rxjs';
import { ToastService } from '../../../core/ui/toast';
import { EmptyStateComponent, MessageBarComponent, StatusPillComponent } from '../../../shared/components';
import { DrApi, Readiness } from '../../../core/api/dr-api';
import { errorMessage } from '../../threat-model/state/threat-model.store';
import { DrFormData, DrFormDialogComponent } from '../components/dr-form-dialog';
import { DrAssistantComponent } from '../components/dr-assistant';
import { DrItemsListComponent } from '../components/dr-items-list';
import { humanize, scoreVariant, SERVICE_FIELDS, toFormValues } from '../state/dr-config';
import { DrContext } from '../state/dr-context';
import { Facts, factsOf, firstOpen, Stage, STAGES } from '../state/dr-guide';

const STEP_STATUS = { done: 'success', warning: 'warning', open: 'open' } as const;

/**
 * The guided workflow (dra-plan's "Guide"): the stages of a plan from the service to the approved
 * plan, with the questions to answer and the forms to fill in each. A stage is done when the data
 * says so; the guide opens on the first stage that is not.
 */
@Component({
  selector: 'tm-dr-guide-page',
  imports: [DrAssistantComponent, DrItemsListComponent, EmptyStateComponent, MatButtonModule, MatCardModule,
    MatIconModule, MatListModule, MatProgressSpinnerModule, MessageBarComponent, RouterLink, StatusPillComponent],
  template: `
    <section class="gd" aria-labelledby="dr-title">
      <header class="gd__head">
        <div>
          <h1 id="dr-title" class="tm-h2">Guide{{ ctx.selected() ? ": " + ctx.selected()!.name : "" }}</h1>
          <p class="tm-body-sm gd__sub">Plan the recovery of an IT service, one stage at a time.</p>
        </div>
      </header>

      @if (error(); as err) {
        <tm-message-bar type="danger" role="alert">
          {{ err }}
          <button matButton="outlined" type="button" (click)="retry()">Retry</button>
        </tm-message-bar>
      }

      @if (ctx.selected(); as service) {
        @if (facts(); as f) {
          <div class="gd__ready">
            <span class="tm-body-sbold">Readiness</span>
            @if (readiness(); as r) {
              <tm-pill [variant]="variant(r.score)">{{ r.score }} %</tm-pill>
              <span class="tm-body-sm">{{ doneCount() }} of {{ stages.length }} stages done</span>
              @if (r.gaps.length) {
                <span class="tm-body-sm">Next gap: {{ r.gaps[0].message }}</span>
              }
            }
          </div>

          <div class="gd__steps" role="region" tabindex="0" aria-label="Stages of the plan, scrollable">
            <mat-nav-list class="gd__stepper" aria-label="Stages of the plan">
              @for (s of stages; track s.key; let i = $index) {
                <a mat-list-item [routerLink]="['/disaster-recovery', service.id, 'guide', s.key]"
                   [activated]="i === index()" [attr.aria-current]="i === index() ? 'step' : null"
                   (click)="focusHeading()">
                  <mat-icon matListItemIcon aria-hidden="true">{{ icon(s) }}</mat-icon>
                  <span matListItemTitle>
                    {{ i + 1 }}. {{ s.title }}<span class="gd__sr"> ({{ stateText(s) }})</span>
                  </span>
                </a>
              }
            </mat-nav-list>
          </div>

          @let stage = current();
          <mat-card class="gd__stage" appearance="outlined" role="group" [attr.aria-label]="stage.title">
            <mat-card-content class="gd__stage-body">
            <header class="gd__stage-head">
              <h2 #stageHeading tabindex="-1" class="tm-h4">{{ index() + 1 }}. {{ stage.title }}</h2>
              <tm-pill [variant]="stage.state(f) === 'done' ? 'success' : stage.state(f) === 'warning' ? 'caution' : 'neutral'"
                       [icon]="icon(stage)">
                {{ stage.state(f) === 'done' ? 'Done' : stage.state(f) === 'warning' ? 'Started' : 'Open' }}
              </tm-pill>
              @if (stage.required) { <span class="tm-body-sm gd__sub">Required</span> }
            </header>
            <p class="tm-body-paragraph">{{ stage.intro }}</p>
            <ul class="tm-body gd__questions" aria-label="Questions to answer">
              @for (q of stage.questions; track q) { <li>{{ q }}</li> }
            </ul>
            @if (stage.link; as l) {
              <p class="tm-body-sm">
                <a [routerLink]="['/disaster-recovery', service.id, l.page]">{{ l.label }}</a>
              </p>
            }

            @if (stage.key === 'service') {
              <dl class="gd__facts">
                <dt class="tm-body-sm">IT service</dt><dd class="tm-body">{{ service.name }}</dd>
                <dt class="tm-body-sm">Owner</dt><dd class="tm-body">{{ service.owner || 'No owner yet' }}</dd>
                <dt class="tm-body-sm">Criticality</dt><dd class="tm-body">{{ humanize(service.criticality ?? 'tier3') }}</dd>
                <dt class="tm-body-sm">MTPD</dt><dd class="tm-body">{{ min(service.mtpdMinutes) }}</dd>
                <dt class="tm-body-sm">RTO</dt><dd class="tm-body">{{ min(service.rtoMinutes) }}</dd>
                <dt class="tm-body-sm">RPO</dt><dd class="tm-body">{{ min(service.rpoMinutes) }}</dd>
              </dl>
              <p class="tm-body-sm gd__sub">
                The IT service is the project: rename it or change its description in the project tree.
              </p>
              <div><button matButton="outlined" type="button" (click)="editService()">Edit owner and objectives</button></div>
            }
            @for (k of stage.kinds; track k) {
              <tm-dr-items-list [kind]="k" [serviceId]="service.id" (changed)="reload()" />
            }
            <tm-dr-assistant [stage]="stage.key" [serviceId]="service.id"
                             (accepted)="ctx.load()" (pending)="aiPending.set($event)" />
            </mat-card-content>
          </mat-card>

          <nav class="gd__nav" aria-label="Stage navigation">
            <button matButton="outlined" type="button" [disabled]="index() === 0" (click)="go(index() - 1)">
              <mat-icon>arrow_back</mat-icon>Back
            </button>
            @if (index() < stages.length - 1) {
              <button [matButton]="aiPending() ? 'outlined' : 'filled'" type="button" (click)="go(index() + 1)">
                Next: {{ stages[index() + 1].title }}
              </button>
            } @else {
              <button [matButton]="aiPending() ? 'outlined' : 'filled'" type="button" (click)="plan()">Go to the plan</button>
            }
          </nav>
        } @else if (!error()) {
          <p class="tm-body-sm gd__loading" role="status"><mat-spinner diameter="18" aria-hidden="true" /> Loading the guide…</p>
        }
      } @else if (!ctx.loaded()) {
        <p class="tm-body-sm gd__loading" role="status"><mat-spinner diameter="18" aria-hidden="true" /> Loading the IT service…</p>
      } @else if (!error()) {
        <tm-empty-state header="IT service not found" icon="search_off"
                        description="This project does not exist or is not in your tenant. Pick a project in the tree." />
      }
    </section>
  `,
  styles: `
    .gd { display: flex; flex-direction: column; gap: var(--tm-space-60);
      padding: var(--tm-space-60) var(--tm-space-60); }
    .gd__head { display: flex; align-items: flex-end; flex-wrap: wrap; gap: var(--tm-space-60); }
    .gd__head > div { flex: 1; min-width: var(--tm-size-160); }
    .gd__sub { color: var(--mat-sys-on-surface-variant); }
    .gd__ready { display: flex; align-items: center; flex-wrap: wrap; gap: var(--tm-space-40); }
    .gd__stage { display: block; width: 100%; }
    .gd__stage-body { display: flex; flex-direction: column; gap: var(--tm-space-40);
      padding: var(--tm-space-60) var(--tm-space-60); }
    .gd__stage-head { display: flex; align-items: center; flex-wrap: wrap; gap: var(--tm-space-40); }
    .gd__questions { margin: 0; padding-left: var(--tm-space-60); list-style: disc; }
    .gd__steps { overflow-x: auto; }
    .gd__stepper { display: flex; flex-wrap: nowrap; padding: 0; }
    .gd__stepper a { flex: 0 0 auto; white-space: nowrap; }
    .gd__facts { display: grid; grid-template-columns: max-content 1fr; gap: var(--tm-space-20) var(--tm-space-60); margin: 0; }
    .gd__facts dd { margin: 0; }
    .gd__loading { display: flex; align-items: center; gap: var(--tm-space-20); }
    .gd__nav { display: flex; flex-wrap: wrap; justify-content: space-between; gap: var(--tm-space-40); }
    .gd__sr { position: absolute; width: var(--tm-space-10); height: var(--tm-space-10); overflow: hidden; clip-path: inset(50%); }
    a { color: var(--mat-sys-primary); text-decoration: underline; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DrGuidePageComponent {
  readonly ctx = inject(DrContext);
  private readonly api = inject(DrApi);
  private readonly router = inject(Router);
  private readonly stageParam = toSignal(inject(ActivatedRoute).paramMap);
  private readonly dialog = inject(MatDialog);
  private readonly toasts = inject(ToastService);

  private readonly title = inject(Title);
  private readonly heading = viewChild<ElementRef<HTMLElement>>('stageHeading');
  /** The project the counts belong to, so another project never shows them. */
  private factsFor: string | null = null;
  readonly stages = STAGES;
  /** Proposals are waiting: their *Accept* is then the primary button of the view. */
  readonly aiPending = signal(false);
  readonly humanize = humanize;
  readonly facts = signal<Facts | null>(null);
  readonly readiness = signal<Readiness | null>(null);
  readonly error = signal<string | null>(null);
  /** The stage in the URL (`…/guide/<stage>`); without one, the first that is not done. */
  readonly index = computed(() => {
    const i = STAGES.findIndex(s => s.key === this.stageParam()?.get('stage'));
    return i >= 0 ? i : this.facts() ? firstOpen(this.facts()!) : 0;
  });
  readonly current = computed<Stage>(() => STAGES[this.index()]);
  readonly doneCount = computed(() => {
    const f = this.facts();
    return f ? STAGES.filter(s => s.state(f) === 'done').length : 0;
  });

  constructor() {
    // The counts need the IT service itself, which arrives after the project id does.
    effect(() => {
      const s = this.ctx.selected();
      untracked(() => {
        if (this.factsFor !== (s?.id ?? null)) {
          this.facts.set(null);
          this.readiness.set(null);
          this.factsFor = s?.id ?? null;
        }
        this.title.setTitle(s ? `Guide: ${s.name} - TestModeller` : 'Guide - TestModeller');
        void this.reload();
      });
    });
  }

  min(v: number | null | undefined): string {
    return v === null || v === undefined ? 'Not set' : `${v} min`;
  }

  variant(score: number): 'success' | 'warning' | 'danger' {
    return scoreVariant(score);
  }

  status(s: Stage): 'success' | 'warning' | 'open' {
    const f = this.facts();
    return f ? STEP_STATUS[s.state(f)] : 'open';
  }

  /** The state of a stage in words: the stepper's icon and colour are not enough on their own. */
  stateText(s: Stage): string {
    const f = this.facts();
    const st = f ? s.state(f) : 'open';
    return st === 'done' ? 'done' : st === 'warning' ? 'started' : 'open';
  }

  /** Material icon of a stage's state; the state is also in words, so the icon is not the only carrier. */
  icon(s: Stage): string {
    const f = this.facts();
    const st = f ? s.state(f) : 'open';
    return st === 'done' ? 'check_circle' : st === 'warning' ? 'pending' : 'radio_button_unchecked';
  }

  /** The link already navigates; keyboard and screen reader users land on the new stage's heading. */
  focusHeading(): void {
    setTimeout(() => this.heading()?.nativeElement.focus(), 50);
  }

  retry(): void {
    this.error.set(null);
    void this.ctx.load();
    void this.reload();
  }

  /** Each stage is a route, so it can be linked and the back button works. */
  go(i: number): void {
    const id = this.ctx.selectedId();
    if (id && i >= 0 && i < STAGES.length) {
      void this.router.navigate(['/disaster-recovery', id, 'guide', STAGES[i].key]).then(() => {
        // Keyboard and screen reader users land on the new stage, not on the old button.
        setTimeout(() => this.heading()?.nativeElement.focus());
      });
    }
  }

  plan(): void {
    void this.router.navigate(['/disaster-recovery', this.ctx.selectedId(), 'plan']);
  }

  /** Counts what the stages need; called on open and after every change in an embedded list. */
  async reload(): Promise<void> {
    const service = this.ctx.selected();
    if (!service) {
      this.facts.set(null);
      return;
    }
    try {
      const list = (k: Parameters<DrApi['listItems']>[1]) => this.api.listItems(service.id, k);
      const [impacts, elements, deps, disr, strat, runbooks, roles, rules, tests, versions, readiness] =
        await Promise.all([
          list('business-impacts'), list('elements'), list('dependencies'), list('disruptions'),
          list('strategies'), list('runbooks'), list('roles'), list('communication-rules'), list('tests'),
          this.api.planVersions(service.id), this.api.readiness(service.id),
        ]);
      if (this.ctx.selectedId() !== service.id) return;
      this.readiness.set(readiness);
      this.facts.set(factsOf(service, { impacts, elements, deps, disr, strat, runbooks, roles, rules, tests, versions }));
      this.error.set(null);
    } catch (e) {
      this.error.set(errorMessage(e));
    }
  }

  async editService(): Promise<void> {
    const s = this.ctx.selected();
    if (!s) return;
    const data: DrFormData = {
      heading: `Edit ${s.name}`, action: 'Save changes', fields: SERVICE_FIELDS,
      values: toFormValues(SERVICE_FIELDS, { ...s }), refs: {},
      save: body => this.api.updateService(s.id, s.version, body as never),
    };
    const ref = this.dialog.open<DrFormDialogComponent, DrFormData, boolean>(DrFormDialogComponent, {
      data, width: '30rem', maxWidth: '95vw',
    });
    if (!(await firstValueFrom(ref.afterClosed()))) return;
    await this.ctx.load();
    await this.reload();
    this.toasts.show({ message: 'IT service saved', type: 'success' });
  }
}
