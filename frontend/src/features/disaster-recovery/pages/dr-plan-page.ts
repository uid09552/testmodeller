import { ChangeDetectionStrategy, Component, effect, inject, signal, untracked } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { ToastService } from '../../../core/ui/toast';
import { MessageBarComponent, PageHeaderComponent } from '../../../shared/components';
import { saveBlob } from '../components/dr-evidence-dialog';
import { DrApi, PlanVersion } from '../../../core/api/dr-api';
import { errorMessage } from '../../threat-model/state/threat-model.store';
import { DrContext } from '../state/dr-context';

/**
 * The DR plan (handbook) of an IT service: the live draft as Markdown, and the approved,
 * frozen versions. The text is shown as plain text, never rendered as HTML, and can be
 * downloaded so the plan stays readable when the tool is not.
 */
@Component({
  selector: 'tm-dr-plan-page',
  imports: [PageHeaderComponent, MatButtonModule, MatProgressSpinnerModule, MessageBarComponent],
  template: `
    <section class="dr" aria-labelledby="dr-title">
      <tm-page-header title="Plan" subtitle="The handbook is generated from the data. Approving freezes it as a new version." titleId="dr-title">
        <button matButton="filled" type="button" [disabled]="!ctx.selectedId() || busy()"
                [attr.aria-busy]="busy()" (click)="approve()">
          @if (busy()) { <mat-spinner diameter="16" aria-label="Approving" /> }
          Approve plan
        </button>
      </tm-page-header>

      @if (error(); as err) {
        <tm-message-bar type="danger">{{ err }}</tm-message-bar>
      }
      @if (ctx.selectedId() && loaded()) {
        <section aria-labelledby="dr-versions">
          <h2 id="dr-versions" class="tm-h4">Approved versions</h2>
          @for (v of versions(); track v.id) {
            <div class="dr__row">
              <span class="tm-body">
                Version {{ v.version }}, {{ date(v.approvedAt) }}{{ v.approvedBy ? ' by ' + v.approvedBy : '' }},
                readiness {{ v.readinessScore }} %
              </span>
              <span>
                <button matButton="outlined" type="button" (click)="open(v)"
                        [attr.aria-label]="'Show version ' + v.version">Show</button>
              </span>
            </div>
          } @empty {
            <p class="tm-body">Not approved yet.</p>
          }
        </section>

        <section aria-labelledby="dr-text">
          <div class="dr__row">
            <h2 id="dr-text" class="tm-h4">{{ shownTitle() }}</h2>
            <span>
              @if (shown() !== draft()) {
                <button matButton type="button" (click)="showDraft()">Back to the draft</button>
              }
              <button matButton="outlined" type="button" (click)="download()">Download Markdown</button>
              <button matButton="outlined" type="button" (click)="evidencePackage()">Download evidence package</button>
            </span>
          </div>
          <pre class="dr__text tm-code" tabindex="0" aria-label="Handbook text">{{ shown() }}</pre>
        </section>
      }
    </section>
  `,
  styles: `
    .dr { display: flex; flex-direction: column; gap: var(--tm-space-30);
      padding: var(--tm-space-30) var(--tm-space-50); }
    .dr__sub { color: var(--mat-sys-on-surface-variant); }
    .dr__row { display: flex; align-items: center; justify-content: space-between;
      gap: var(--tm-space-40); padding-block: var(--tm-space-20); }
    .dr__text { white-space: pre-wrap; overflow-wrap: anywhere; max-height: var(--tm-size-200);
      min-height: var(--tm-space-120); overflow: auto;
      padding: var(--tm-space-40) var(--tm-space-40);
      background: var(--mat-sys-surface-container-low);
      border: var(--tm-border-default) solid var(--mat-sys-outline-variant); }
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
      void this.ctx.reloadFacts();
    } catch (e) {
      this.error.set(errorMessage(e));
    } finally {
      this.busy.set(false);
    }
  }

  /** Every evidence file with a manifest of checksums, as one zip (ADR 0080). */
  async evidencePackage(): Promise<void> {
    const service = this.ctx.selectedId();
    if (!service) return;
    try {
      saveBlob(await this.api.evidencePackage(service), 'evidence-package.zip');
    } catch (e) {
      this.error.set(errorMessage(e));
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
