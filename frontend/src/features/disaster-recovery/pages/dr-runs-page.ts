import {
  ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked,
} from '@angular/core';
import { IxModule, ModalService, ToastService } from '@siemens/ix-angular';
import { DrApi, Run, RunStep, StepState } from '../../../core/api/dr-api';
import { ApiError } from '../../../core/api/api-error';
import { errorMessage } from '../../threat-model/state/threat-model.store';
import { DrFormData, DrFormDialogComponent } from '../components/dr-form-dialog';
import { Field, humanize } from '../state/dr-config';
import { DrContext } from '../state/dr-context';
import { ServicePickerComponent } from './service-picker';

/** What a step can do next; `note` means the server wants a reason. */
interface Move {
  to: StepState;
  label: string;
  note?: boolean;
  variant: 'secondary' | 'danger-secondary';
}

const MOVES: Record<StepState, Move[]> = {
  pending: [
    { to: 'in_progress', label: 'Start', variant: 'secondary' },
    { to: 'skipped', label: 'Skip', note: true, variant: 'secondary' },
  ],
  in_progress: [
    { to: 'done', label: 'Done', variant: 'secondary' },
    { to: 'failed', label: 'Failed', note: true, variant: 'danger-secondary' },
  ],
  failed: [
    { to: 'in_progress', label: 'Retry', variant: 'secondary' },
    { to: 'skipped', label: 'Skip', note: true, variant: 'secondary' },
  ],
  done: [],
  skipped: [],
};

const PILL: Record<StepState, 'neutral' | 'information' | 'success' | 'danger' | 'caution'> = {
  pending: 'neutral', in_progress: 'information', done: 'success', failed: 'danger', skipped: 'caution',
};

/**
 * Recovery runs of an IT service: the steps of the declared runbook as a checklist.
 * Every move is a server-checked transition; the run version in `If-Match` keeps two
 * responders from overwriting each other.
 */
@Component({
  selector: 'tm-dr-runs-page',
  imports: [IxModule, ServicePickerComponent],
  template: `
    <section class="dr" aria-labelledby="dr-title">
      <header class="dr__head">
        <div>
          <h1 id="dr-title" class="typography-h2">Recovery runs</h1>
          <p class="typography-body-sm dr__sub">
            Work through a declared recovery step by step. Declare one from a runbook.
          </p>
        </div>
        <tm-dr-service-picker />
      </header>

      @if (error(); as err) {
        <ix-message-bar type="danger" [persistent]="true">{{ err }}</ix-message-bar>
      }
      @if (ctx.selectedId() && loaded()) {
        @if (runs().length === 0) {
          <ix-empty-state header="No recoveries yet"
                          description="Declare a recovery from a runbook of this IT service." />
        } @else {
          <ix-select label="Recovery run" [value]="runId() ?? ''" (valueChange)="pick($event)">
            @for (r of runs(); track r.id) {
              <ix-select-item [value]="r.id" [label]="runLabel(r)" />
            }
          </ix-select>
        }
        @if (run(); as r) {
          <section class="dr__run" [attr.aria-label]="'Recovery run ' + r.runbookName">
            <div class="dr__run-head">
              <h2 class="typography-h4">{{ r.runbookName }}</h2>
              <ix-pill [variant]="r.status === 'active' ? 'information' : r.outcome === 'completed' ? 'success' : 'warning'">
                {{ r.status === 'active' ? 'Active' : r.outcome === 'completed' ? 'Closed, completed' : 'Closed, aborted' }}
              </ix-pill>
              <span class="typography-body-sm">{{ progress(r) }}</span>
              @if (r.status === 'active') {
                <ix-button variant="secondary" (click)="close(r)">Close recovery</ix-button>
              }
            </div>
            <table class="ix-table" aria-label="Steps">
              <thead>
                <tr><th scope="col">Phase</th><th scope="col">Step</th><th scope="col">Role</th>
                  <th scope="col">State</th><th scope="col"><span class="dr__sr">Actions</span></th></tr>
              </thead>
              <tbody>
                @for (s of r.steps; track s.id) {
                  <tr>
                    <td>{{ humanize(s.phase) }}</td>
                    <td>
                      <span class="typography-body-sbold">{{ s.title }}</span>
                      @if (s.instructions) { <p class="typography-body-sm">{{ s.instructions }}</p> }
                      @if (s.note) { <p class="typography-body-sm">Note: {{ s.note }}</p> }
                    </td>
                    <td>{{ s.ownerRole || '–' }}</td>
                    <td><ix-pill [variant]="pill[s.state]">{{ humanize(s.state) }}</ix-pill></td>
                    <td class="dr__actions">
                      @if (r.status === 'active') {
                        @for (m of moves[s.state]; track m.to) {
                          <ix-button [variant]="m.variant" [loading]="busy() === s.id"
                                     [disabled]="busy() !== null" (click)="move(r, s, m)"
                                     [attr.aria-label]="m.label + ': ' + s.title">{{ m.label }}</ix-button>
                        }
                      }
                    </td>
                  </tr>
                }
              </tbody>
            </table>
            @if (r.lessonsLearned) {
              <h3 class="typography-h5">Lessons learned</h3>
              <p class="typography-body-paragraph">{{ r.lessonsLearned }}</p>
            }
          </section>
        }
      }
    </section>
  `,
  styles: `
    .dr { display: flex; flex-direction: column; gap: var(--si-sys-sizing-spacing-y-60);
      padding: var(--si-sys-sizing-spacing-y-60) var(--si-sys-sizing-spacing-x-60); }
    .dr__head { display: flex; align-items: flex-end; flex-wrap: wrap;
      gap: var(--si-sys-sizing-spacing-x-60); }
    .dr__head > div { flex: 1; min-width: var(--si-sys-sizing-size-160); }
    .dr__sub { color: var(--si-sys-color-text-secondary); }
    .dr__run { display: flex; flex-direction: column; gap: var(--si-sys-sizing-spacing-y-40); }
    .dr__run-head { display: flex; align-items: center; flex-wrap: wrap;
      gap: var(--si-sys-sizing-spacing-x-40); }
    .dr__actions { display: flex; gap: var(--si-sys-sizing-spacing-x-20); }
    .dr__sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DrRunsPageComponent {
  readonly ctx = inject(DrContext);
  private readonly api = inject(DrApi);
  private readonly modals = inject(ModalService);
  private readonly toasts = inject(ToastService);

  readonly moves = MOVES;
  readonly pill = PILL;
  readonly humanize = humanize;
  readonly runs = signal<Run[]>([]);
  readonly runId = signal<string | null>(null);
  readonly loaded = signal(false);
  readonly error = signal<string | null>(null);
  /** Id of the step being moved. */
  readonly busy = signal<string | null>(null);
  readonly run = computed(() => this.runs().find(r => r.id === this.runId()) ?? null);

  constructor() {
    void this.ctx.load();
    effect(() => {
      const id = this.ctx.selectedId();
      untracked(() => void this.reload(id));
    });
  }

  runLabel(r: Run): string {
    const state = r.status === 'active' ? 'active' : r.outcome ?? 'closed';
    return `${r.runbookName}, ${new Date(r.declaredAt).toLocaleString()} (${state})`;
  }

  progress(r: Run): string {
    const done = r.steps.filter(s => s.state === 'done' || s.state === 'skipped').length;
    return `${done} of ${r.steps.length} steps done or skipped`;
  }

  pick(e: Event): void {
    const v = (e as CustomEvent<string | string[]>).detail;
    this.runId.set(String(Array.isArray(v) ? (v[0] ?? '') : (v ?? '')) || null);
  }

  private async reload(service: string | null): Promise<void> {
    this.runs.set([]);
    this.loaded.set(false);
    this.error.set(null);
    if (!service) return;
    try {
      const runs = await this.api.listRuns(service);
      if (this.ctx.selectedId() !== service) return;
      this.runs.set(runs);
      this.runId.set(runs.find(r => r.status === 'active')?.id ?? runs[0]?.id ?? null);
      this.loaded.set(true);
    } catch (e) {
      this.error.set(errorMessage(e));
    }
  }

  private replace(updated: Run): void {
    this.runs.update(all => all.map(r => (r.id === updated.id ? updated : r)));
  }

  /** A stale version means someone else moved the run: reload instead of overwriting. */
  private async failed(e: unknown, service: string): Promise<void> {
    this.error.set(errorMessage(e));
    if (e instanceof ApiError && (e.status === 412 || e.status === 409)) await this.reload(service);
  }

  async move(r: Run, s: RunStep, m: Move): Promise<void> {
    const service = this.ctx.selectedId();
    if (!service || this.busy()) return;
    let note: string | undefined;
    if (m.note) {
      note = await this.ask('Why?', `${m.label}: ${s.title}`, m.label,
        [{ key: 'note', label: 'Reason', type: 'textarea', required: true, max: 2000 }], 'note');
      if (note === undefined) return;
    }
    this.busy.set(s.id);
    this.error.set(null);
    try {
      this.replace(await this.api.transitionStep(service, r, s.id, m.to, note));
    } catch (e) {
      await this.failed(e, service);
    } finally {
      this.busy.set(null);
    }
  }

  async close(r: Run): Promise<void> {
    const service = this.ctx.selectedId();
    if (!service) return;
    const open = r.steps.filter(s => s.state !== 'done' && s.state !== 'skipped').length;
    const lessons = await this.ask(
      'Close recovery',
      open ? `${open} step(s) are not done: the recovery is closed as aborted.` : 'Close the recovery.',
      'Close recovery',
      [{ key: 'lessonsLearned', label: 'Lessons learned', type: 'textarea', max: 8000 }],
      'lessonsLearned');
    if (lessons === undefined) return;
    try {
      this.replace(await this.api.closeRun(service, r, lessons || undefined));
      this.toasts.show({ message: 'Recovery closed', type: 'success' });
    } catch (e) {
      await this.failed(e, service);
    }
  }

  /** Opens the form dialog for one text; resolves with it, or `undefined` when cancelled. */
  private async ask(
    heading: string, _hint: string, action: string, fields: Field[], key: string,
  ): Promise<string | undefined> {
    let answer: string | undefined;
    const data: DrFormData = {
      heading, action, fields, values: {}, refs: {},
      save: async body => { answer = String(body[key] ?? ''); },
    };
    const modal = await this.modals.open<DrFormData, boolean>({
      content: DrFormDialogComponent, data, size: '480',
    });
    return new Promise(resolve => {
      modal.onClose.once(() => resolve(answer));
      modal.onDismiss.once(() => resolve(undefined));
    });
  }
}
