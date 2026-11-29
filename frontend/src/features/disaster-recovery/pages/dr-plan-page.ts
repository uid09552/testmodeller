import { ChangeDetectionStrategy, Component, effect, inject, signal, untracked } from '@angular/core';
import { IxModule, ToastService } from '@siemens/ix-angular';
import { DrApi, PlanVersion } from '../../../core/api/dr-api';
import { errorMessage } from '../../threat-model/state/threat-model.store';
import { DrContext } from '../state/dr-context';
import { ServicePickerComponent } from './service-picker';

/**
 * The DR plan (handbook) of an IT service: the live draft as Markdown, and the approved,
 * frozen versions. The text is shown as plain text, never rendered as HTML, and can be
 * downloaded so the plan stays readable when the tool is not.
 */
@Component({
  selector: 'tm-dr-plan-page',
  imports: [IxModule, ServicePickerComponent],
  template: `
    <section class="dr" aria-labelledby="dr-title">
      <header class="dr__head">
        <div>
          <h1 id="dr-title" class="typography-h2">Plan</h1>
          <p class="typography-body-sm dr__sub">
            The handbook is generated from the data. Approving freezes it as a new version.
          </p>
        </div>
        <tm-dr-service-picker />
        <ix-button variant="primary" [disabled]="!ctx.selectedId()" [loading]="busy()" (click)="approve()">
          Approve plan
        </ix-button>
      </header>

      @if (error(); as err) {
        <ix-message-bar type="danger" [persistent]="true">{{ err }}</ix-message-bar>
      }
      @if (ctx.selectedId() && loaded()) {
        <section aria-labelledby="dr-versions">
          <h2 id="dr-versions" class="typography-h4">Approved versions</h2>
          @for (v of versions(); track v.id) {
            <div class="dr__row">
              <span class="typography-body">
                Version {{ v.version }}, {{ date(v.approvedAt) }}{{ v.approvedBy ? ' by ' + v.approvedBy : '' }},
                readiness {{ v.readinessScore }} %
              </span>
              <span>
                <ix-button variant="secondary" (click)="open(v)"
                           [attr.aria-label]="'Show version ' + v.version">Show</ix-button>
              </span>
            </div>
          } @empty {
            <p class="typography-body">Not approved yet.</p>
          }
        </section>

        <section aria-labelledby="dr-text">
          <div class="dr__row">
            <h2 id="dr-text" class="typography-h4">{{ shownTitle() }}</h2>
            <span>
              @if (shown() !== draft()) {
                <ix-button variant="tertiary" (click)="showDraft()">Back to the draft</ix-button>
              }
              <ix-button variant="secondary" (click)="download()">Download Markdown</ix-button>
            </span>
          </div>
          <pre class="dr__text typography-code" tabindex="0" aria-label="Handbook text">{{ shown() }}</pre>
        </section>
      }
    </section>
  `,
  styles: `
    .dr { display: flex; flex-direction: column; gap: var(--si-sys-sizing-spacing-y-60);
      padding: var(--si-sys-sizing-spacing-y-60) var(--si-sys-sizing-spacing-x-60); }
    .dr__head { display: flex; align-items: flex-end; flex-wrap: wrap; gap: var(--si-sys-sizing-spacing-x-60); }
    .dr__head > div { flex: 1; min-width: var(--si-sys-sizing-size-160); }
    .dr__sub { color: var(--si-sys-color-text-secondary); }
    .dr__row { display: flex; align-items: center; justify-content: space-between;
      gap: var(--si-sys-sizing-spacing-x-40); padding-block: var(--si-sys-sizing-spacing-y-20); }
    .dr__text { white-space: pre-wrap; overflow-wrap: anywhere; max-height: var(--si-sys-sizing-size-200);
      min-height: var(--si-sys-sizing-size-120); overflow: auto;
      padding: var(--si-sys-sizing-spacing-y-40) var(--si-sys-sizing-spacing-x-40);
      background: var(--si-sys-color-background-1);
      border: var(--si-sys-sizing-border-width-default) solid var(--si-sys-color-border-4); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DrPlanPageComponent {
  readonly ctx = inject(DrContext);
  private readonly api = inject(DrApi);
  private readonly toasts = inject(ToastService);

  readonly draft = signal('');
  readonly shown = signal('');
  readonly shownTitle = signal('Draft');
  readonly versions = signal<PlanVersion[]>([]);
  readonly loaded = signal(false);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);

  constructor() {
    void this.ctx.load();
    effect(() => {
      const id = this.ctx.selectedId();
      untracked(() => void this.reload(id));
    });
  }

  date(iso: string): string {
    return new Date(iso).toLocaleDateString();
  }

  private async reload(service: string | null): Promise<void> {
    this.loaded.set(false);
    this.error.set(null);
    if (!service) return;
    try {
      const [md, versions] = await Promise.all([this.api.handbook(service), this.api.planVersions(service)]);
      if (this.ctx.selectedId() !== service) return;
      this.draft.set(md);
      this.shown.set(md);
      this.shownTitle.set('Draft');
      this.versions.set(versions);
      this.loaded.set(true);
    } catch (e) {
      this.error.set(errorMessage(e));
    }
  }

  showDraft(): void {
    this.shown.set(this.draft());
    this.shownTitle.set('Draft');
  }

  async open(v: PlanVersion): Promise<void> {
    const service = this.ctx.selectedId();
    if (!service) return;
    try {
      const full = await this.api.planVersion(service, v.id);
      this.shown.set(full.markdown ?? '');
      this.shownTitle.set(`Version ${v.version}`);
    } catch (e) {
      this.error.set(errorMessage(e));
    }
  }

  async approve(): Promise<void> {
    const service = this.ctx.selectedId();
    if (!service || this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      const v = await this.api.approvePlan(service);
      this.toasts.show({ message: `Plan approved as version ${v.version}`, type: 'success' });
      await this.reload(service);
    } catch (e) {
      this.error.set(errorMessage(e));
    } finally {
      this.busy.set(false);
    }
  }

  download(): void {
    const blob = new Blob([this.shown()], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `dr-plan-${this.shownTitle().toLowerCase().replace(/\W+/g, '-')}.md`;
    a.click();
    URL.revokeObjectURL(url);
  }
}
