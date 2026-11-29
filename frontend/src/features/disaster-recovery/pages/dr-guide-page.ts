import {
  ChangeDetectionStrategy, Component, computed, effect, ElementRef, inject, signal, untracked, viewChild,
} from '@angular/core';
import { Title } from '@angular/platform-browser';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { IxModule, ModalService, ToastService } from '@siemens/ix-angular';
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
  imports: [IxModule, RouterLink, DrItemsListComponent, DrAssistantComponent],
  template: `
    <section class="gd" aria-labelledby="dr-title">
      <header class="gd__head">
        <div>
          <h1 id="dr-title" class="typography-h2">Guide{{ ctx.selected() ? ": " + ctx.selected()!.name : "" }}</h1>
          <p class="typography-body-sm gd__sub">Plan the recovery of an IT service, one stage at a time.</p>
        </div>
      </header>

      @if (error(); as err) {
        <ix-message-bar type="danger" [persistent]="true" role="alert">
          {{ err }}
          <ix-button variant="secondary" (click)="retry()">Retry</ix-button>
        </ix-message-bar>
      }

      @if (ctx.selected(); as service) {
        @if (facts(); as f) {
          <div class="gd__ready">
            <span class="typography-body-sbold">Readiness</span>
            @if (readiness(); as r) {
              <ix-pill [variant]="variant(r.score)">{{ r.score }} %</ix-pill>
              <span class="typography-body-sm">{{ doneCount() }} of {{ stages.length }} stages done</span>
              @if (r.gaps.length) {
                <span class="typography-body-sm">Next gap: {{ r.gaps[0].message }}</span>
              }
            }
          </div>

          <div class="gd__steps">
          <ix-workflow-steps clickable [selectedIndex]="index()" (stepSelected)="go($event.detail)"
                             aria-label="Stages of the plan">
            @for (s of stages; track s.key; let i = $index) {
              <ix-workflow-step [status]="status(s)" [selected]="i === index()">
                {{ s.title }}<span class="gd__sr"> ({{ stateText(s) }})</span>
              </ix-workflow-step>
            }
          </ix-workflow-steps>
          </div>

          @let stage = current();
          <article class="gd__stage" [attr.aria-label]="stage.title">
            <header class="gd__stage-head">
              <h2 #stageHeading tabindex="-1" class="typography-h4">{{ index() + 1 }}. {{ stage.title }}</h2>
              <ix-pill [variant]="stage.state(f) === 'done' ? 'success' : stage.state(f) === 'warning' ? 'caution' : 'neutral'">
                {{ stage.state(f) === 'done' ? 'Done' : stage.state(f) === 'warning' ? 'Started' : 'Open' }}
              </ix-pill>
              @if (stage.required) { <span class="typography-body-sm gd__sub">Required</span> }
            </header>
            <p class="typography-body-paragraph">{{ stage.intro }}</p>
            <ul class="typography-body gd__questions" aria-label="Questions to answer">
              @for (q of stage.questions; track q) { <li>{{ q }}</li> }
            </ul>
            @if (stage.link; as l) {
              <p class="typography-body-sm">
                <a [routerLink]="['/disaster-recovery', service.id, l.page]">{{ l.label }}</a>
              </p>
            }

            @if (stage.key === 'service') {
              <dl class="gd__facts typography-body">
                <dt>IT service</dt><dd>{{ service.name }}</dd>
                <dt>Owner</dt><dd>{{ service.owner || 'Not set' }}</dd>
                <dt>Criticality</dt><dd>{{ humanize(service.criticality ?? 'tier3') }}</dd>
                <dt>MTPD</dt><dd>{{ min(service.mtpdMinutes) }}</dd>
                <dt>RTO</dt><dd>{{ min(service.rtoMinutes) }}</dd>
                <dt>RPO</dt><dd>{{ min(service.rpoMinutes) }}</dd>
              </dl>
              <p class="typography-body-sm gd__sub">
                The IT service is the project: rename it or change its description in the project tree.
              </p>
              <div><ix-button variant="secondary" (click)="editService()">Edit owner and objectives</ix-button></div>
            }
            @for (k of stage.kinds; track k) {
              <tm-dr-items-list [kind]="k" [serviceId]="service.id" (changed)="reload()" />
            }
            <tm-dr-assistant [stage]="stage.key" [serviceId]="service.id"
                             (accepted)="ctx.load()" (pending)="aiPending.set($event)" />
          </article>

          <nav class="gd__nav" aria-label="Stage navigation">
            <ix-button variant="secondary" [disabled]="index() === 0" (click)="go(index() - 1)">Back</ix-button>
            @if (index() < stages.length - 1) {
              <ix-button [variant]="aiPending() ? 'secondary' : 'primary'" (click)="go(index() + 1)">
                Next: {{ stages[index() + 1].title }}
              </ix-button>
            } @else {
              <ix-button [variant]="aiPending() ? 'secondary' : 'primary'" (click)="plan()">Go to the plan</ix-button>
            }
          </nav>
        } @else if (!error()) {
          <p class="typography-body-sm" role="status"><ix-spinner size="sm" aria-hidden="true" /> Loading the guide…</p>
        }
      } @else if (!ctx.loaded()) {
        <p class="typography-body-sm" role="status"><ix-spinner size="sm" aria-hidden="true" /> Loading the IT service…</p>
      } @else if (!error()) {
        <ix-empty-state header="IT service not found"
                        description="This project does not exist or is not in your tenant. Pick a project in the tree." />
      }
    </section>
  `,
  styles: `
    .gd { display: flex; flex-direction: column; gap: var(--si-sys-sizing-spacing-y-60);
      padding: var(--si-sys-sizing-spacing-y-60) var(--si-sys-sizing-spacing-x-60); }
    .gd__head { display: flex; align-items: flex-end; flex-wrap: wrap; gap: var(--si-sys-sizing-spacing-x-60); }
    .gd__head > div { flex: 1; min-width: var(--si-sys-sizing-size-160); }
    .gd__sub { color: var(--si-sys-color-text-secondary); }
    .gd__ready { display: flex; align-items: center; flex-wrap: wrap; gap: var(--si-sys-sizing-spacing-x-40); }
    .gd__stage { display: flex; flex-direction: column; gap: var(--si-sys-sizing-spacing-y-40);
      padding: var(--si-sys-sizing-spacing-y-60) var(--si-sys-sizing-spacing-x-60);
      background: var(--si-sys-color-background-1);
      border: var(--si-sys-sizing-border-width-default) solid var(--si-sys-color-border-4); }
    .gd__stage-head { display: flex; align-items: center; flex-wrap: wrap; gap: var(--si-sys-sizing-spacing-x-40); }
    .gd__questions { margin: 0; padding-left: var(--si-sys-sizing-spacing-x-60); list-style: disc; }
    .gd__steps { overflow-x: auto; }
    .gd__facts { display: grid; grid-template-columns: max-content 1fr;
      gap: var(--si-sys-sizing-spacing-y-10) var(--si-sys-sizing-spacing-x-60); margin: 0; }
    .gd__facts dt { color: var(--si-sys-color-text-secondary); }
    .gd__facts dd { margin: 0; }
    .gd__nav { display: flex; flex-wrap: wrap; justify-content: space-between; gap: var(--si-sys-sizing-spacing-x-40); }
    .gd__sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
    a { color: var(--si-sys-color-text-accent); text-decoration: underline; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DrGuidePageComponent {
  readonly ctx = inject(DrContext);
  private readonly api = inject(DrApi);
  private readonly router = inject(Router);
  private readonly stageParam = toSignal(inject(ActivatedRoute).paramMap);
  private readonly modals = inject(ModalService);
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
    const modal = await this.modals.open<DrFormData, boolean>({
      content: DrFormDialogComponent, data, size: '480',
    });
    modal.onClose.once(async saved => {
      if (!saved) return;
      await this.ctx.load();
      await this.reload();
      this.toasts.show({ message: 'IT service saved', type: 'success' });
    });
  }
}
