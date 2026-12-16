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
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { firstValueFrom } from 'rxjs';
import { ToastService } from '../../../core/ui/toast';
import { EmptyStateComponent, MessageBarComponent, PageHeaderComponent, StatusPillComponent } from '../../../shared/components';
import { DrApi } from '../../../core/api/dr-api';
import { DrFormData, DrFormDialogComponent } from '../components/dr-form-dialog';
import { AiButtonComponent } from '../../../shared/components/ai-button/ai-button';
import { DrAssistantComponent } from '../components/dr-assistant';
import { DrItemsListComponent } from '../components/dr-items-list';
import { humanize, scoreVariant, SERVICE_FIELDS, toFormValues } from '../state/dr-config';
import { DrContext } from '../state/dr-context';
import { firstOpen, Stage, STAGES } from '../state/dr-guide';

const STEP_STATUS = { done: 'success', warning: 'warning', open: 'open' } as const;

/**
 * The guided workflow (dra-plan's "Guide"): the stages of a plan from the service to the approved
 * plan, with the questions to answer and the forms to fill in each. A stage is done when the data
 * says so; the guide opens on the first stage that is not.
 */
@Component({
  selector: 'tm-dr-guide-page',
  imports: [AiButtonComponent, DrAssistantComponent, DrItemsListComponent, EmptyStateComponent, MatButtonModule, MatCardModule,
    MatIconModule, MatProgressSpinnerModule, MessageBarComponent, PageHeaderComponent, RouterLink, StatusPillComponent],
  template: `
    <section class="gd" aria-labelledby="dr-title">
      <tm-page-header title="Guide" titleId="dr-title" subtitle="Plan the recovery of an IT service, one stage at a time.">
        @if (readiness(); as r) {
          <span class="tm-body-sm">{{ doneCount() }} of {{ stages.length }} stages done</span>
          @if (r.gaps.length) {
            <span class="tm-body-sm gd__gap" [attr.title]="r.gaps[0].message">Next gap: {{ r.gaps[0].message }}</span>
          }
        }
        <tm-ai-button [open]="aiOpen()" [waiting]="aiPending()" (pressed)="aiOpen.set(!aiOpen())" />
      </tm-page-header>

      @if (error(); as err) {
        <tm-message-bar type="danger" role="alert">
          {{ err }}
          <button matButton="outlined" type="button" (click)="retry()">Retry</button>
        </tm-message-bar>
      }

      @if (ctx.selected(); as service) {
        @if (facts(); as f) {
          <!-- The guided tour: the eight stages in one line, joined by a line, like the steps of a journey. -->
          <ol class="row g-0 m-0 tm-tour" aria-label="Stages of the plan">
            @for (s of stages; track s.key; let i = $index) {
              <li class="col-3 col-md tm-tour__item" [class.tm-tour__item--after-done]="i > 0 && stateText(stages[i - 1]) === 'done'">
                <a class="tm-tour__step" [routerLink]="['/disaster-recovery', service.id, 'guide', s.key]"
                   [attr.aria-current]="i === index() ? 'step' : null"
                   [attr.aria-label]="(i + 1) + '. ' + s.title + ', ' + stateLabel(s).toLowerCase()"
                   [attr.title]="s.title + ': ' + stateLabel(s)" (click)="focusHeading()">
                  <span class="tm-tour__dot tm-tour__dot--{{ stateText(s) }}">
                    @if (stateText(s) === 'done') { <mat-icon aria-hidden="true">check</mat-icon> }
                    @else if (stateText(s) === 'started') { <mat-icon aria-hidden="true">more_horiz</mat-icon> }
                    @else { <span class="tm-body-sm-sbold" aria-hidden="true">{{ i + 1 }}</span> }
                  </span>
                  <span class="tm-tour__label tm-body-sm">{{ s.short }}</span>
                </a>
              </li>
            }
          </ol>

          @let stage = current();
          <mat-card class="gd__stage" appearance="outlined" role="group" [attr.aria-label]="stage.title">
            <mat-card-content class="gd__stage-body">
            <header class="gd__stage-head">
              <h2 #stageHeading tabindex="-1" class="tm-h5">{{ index() + 1 }}. {{ stage.title }}</h2>
              <tm-pill [variant]="stage.state(f) === 'done' ? 'success' : stage.state(f) === 'warning' ? 'caution' : 'neutral'"
                       [icon]="icon(stage)">
                {{ stage.state(f) === 'done' ? 'Done' : stage.state(f) === 'warning' ? 'Started' : 'Open' }}
              </tm-pill>
              @if (stage.required) { <span class="tm-body-sm gd__sub">Required</span> }
              <p class="tm-body-sm gd__intro" [attr.title]="stage.intro">{{ stage.intro }}</p>
              @if (stage.link; as l) {
                <a class="tm-body-sm" [routerLink]="['/disaster-recovery', service.id, l.page]">{{ l.label }}</a>
              }
            </header>
            <ul class="tm-body-sm gd__questions" aria-label="Questions to answer">
              @for (q of stage.questions; track q) { <li>{{ q }}</li> }
            </ul>

            @if (stage.key === 'service') {
              <dl class="gd__facts">
                <div><dt class="tm-body-sm">IT service</dt><dd class="tm-body">{{ service.name }}</dd></div>
                <div><dt class="tm-body-sm">Owner</dt><dd class="tm-body">{{ service.owner || 'No owner yet' }}</dd></div>
                <div><dt class="tm-body-sm">Criticality</dt><dd class="tm-body">{{ humanize(service.criticality ?? 'tier3') }}</dd></div>
                <div><dt class="tm-body-sm">MTPD</dt><dd class="tm-body">{{ min(service.mtpdMinutes) }}</dd></div>
                <div><dt class="tm-body-sm">RTO</dt><dd class="tm-body">{{ min(service.rtoMinutes) }}</dd></div>
                <div><dt class="tm-body-sm">RPO</dt><dd class="tm-body">{{ min(service.rpoMinutes) }}</dd></div>
              </dl>
              <div class="gd__service-actions">
                <p class="tm-body-sm gd__sub">The IT service is the project: rename it or change its description in the project tree.</p>
                <button matButton="outlined" type="button" (click)="editService()">Edit owner and objectives</button>
              </div>
            }
            @for (k of stage.kinds; track k) {
              <tm-dr-items-list [kind]="k" [serviceId]="service.id" (changed)="reload()" />
            }
            <tm-dr-assistant [stage]="stage.key" [serviceId]="service.id" [(open)]="aiOpen"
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
          <p class="tm-body-sm gd__loading" role="status"><mat-spinner diameter="16" aria-hidden="true" /> Loading the guide…</p>
        }
      } @else if (!ctx.loaded()) {
        <p class="tm-body-sm gd__loading" role="status"><mat-spinner diameter="16" aria-hidden="true" /> Loading the IT service…</p>
      } @else if (!error()) {
        <tm-empty-state header="IT service not found" icon="search_off"
                        description="This project does not exist or is not in your tenant. Pick a project in the tree." />
      }
    </section>
  `,
  styles: `
    .gd { display: flex; flex-direction: column; gap: var(--tm-space-30);
      padding: var(--tm-space-30) var(--tm-space-50); }
    .gd__sub { color: var(--mat-sys-on-surface-variant); }
    .gd__gap { max-width: var(--tm-size-180); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .gd__stage { display: block; width: 100%; }
    .gd__stage-body { display: flex; flex-direction: column; gap: var(--tm-space-20);
      padding: var(--tm-space-30) var(--tm-space-40); }
    .gd__stage-head { display: flex; align-items: center; gap: var(--tm-space-30); min-width: 0; }
    .gd__stage-head h2 { margin: 0; flex: none; }
    .gd__intro { margin: 0; flex: 1; min-width: 0; color: var(--mat-sys-on-surface-variant);
      overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .gd__questions { margin: 0; padding-left: var(--tm-space-50); list-style: disc; columns: 2 var(--tm-size-170);
      column-gap: var(--tm-space-70); color: var(--mat-sys-on-surface-variant); }
    .gd__facts { display: flex; flex-wrap: wrap; gap: var(--tm-space-10) var(--tm-space-60); margin: 0; }
    .gd__facts > div { display: flex; align-items: baseline; gap: var(--tm-space-20); }
    .gd__facts dd { margin: 0; }
    .gd__service-actions { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap;
      gap: var(--tm-space-30); }
    .gd__service-actions p { margin: 0; }
    .gd__loading { display: flex; align-items: center; gap: var(--tm-space-20); }
    .gd__nav { display: flex; flex-wrap: wrap; justify-content: space-between; gap: var(--tm-space-30); }
    .gd__stage a { color: var(--mat-sys-primary); text-decoration: underline; }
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
  readonly stages = STAGES;
  /** Proposals are waiting: their *Accept* is then the primary button of the view. */
  readonly aiPending = signal(false);
  /** Whether the AI assistant panel is open; its button is the last action of the page header. */
  readonly aiOpen = signal(false);
  readonly humanize = humanize;
  readonly facts = this.ctx.facts;
  readonly readiness = this.ctx.readiness;
  readonly error = this.ctx.factsError;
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
    effect(() => {
      const s = this.ctx.selected();
      untracked(() => {
        this.title.setTitle(s ? `Guide: ${s.name} - TestModeller` : 'Guide - TestModeller');
        void this.ctx.reloadFacts(false);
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

  /** The state as a visible label (the steps show it, so colour and icon are not the only carriers). */
  stateLabel(s: Stage): string {
    const t = this.stateText(s);
    return t === 'done' ? 'Done' : t === 'started' ? 'Started' : 'Open';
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

  /** Counts what the stages need; called after every change in an embedded list. */
  reload(): Promise<void> {
    return this.ctx.reloadFacts();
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
      data, width: '26rem', maxWidth: '95vw',
    });
    if (!(await firstValueFrom(ref.afterClosed()))) return;
    await this.ctx.load();
    await this.reload();
    this.toasts.show({ message: 'IT service saved', type: 'success' });
  }
}
