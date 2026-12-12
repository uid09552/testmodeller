import {
  ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSelectModule } from '@angular/material/select';
import { MatTableModule } from '@angular/material/table';
import { firstValueFrom } from 'rxjs';
import { fv } from '../../../core/ui/form-events';
import { ToastService } from '../../../core/ui/toast';
import { EmptyStateComponent, MessageBarComponent, StatusPillComponent, PageHeaderComponent } from '../../../shared/components';
import { DrApi, Run, RunStep, StepState } from '../../../core/api/dr-api';
import { ApiError } from '../../../core/api/api-error';
import { errorMessage } from '../../threat-model/state/threat-model.store';
import { DrEvidenceData, DrEvidenceDialogComponent } from '../components/dr-evidence-dialog';
import { DrFormData, DrFormDialogComponent } from '../components/dr-form-dialog';
import { Field, humanize } from '../state/dr-config';
import { DrContext } from '../state/dr-context';

/** What a step can do next; `note` means the server wants a reason. */
interface Move {
  to: StepState;
  label: string;
  note?: boolean;
}

const MOVES: Record<StepState, Move[]> = {
  pending: [
    { to: 'in_progress', label: 'Start' },
    { to: 'skipped', label: 'Skip', note: true },
  ],
  in_progress: [
    { to: 'done', label: 'Done' },
    { to: 'failed', label: 'Failed', note: true },
  ],
  failed: [
    { to: 'in_progress', label: 'Retry' },
    { to: 'skipped', label: 'Skip', note: true },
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
  imports: [MatIconModule, PageHeaderComponent, EmptyStateComponent, MatButtonModule, MatFormFieldModule, MatProgressSpinnerModule, MatSelectModule,
    MatTableModule, MessageBarComponent, StatusPillComponent],
  template: `
    <section class="dr" aria-labelledby="dr-title">
      <tm-page-header title="Recovery runs" subtitle="Work through a declared recovery step by step. Declare one from a runbook." titleId="dr-title"></tm-page-header>

      @if (error(); as err) {
        <tm-message-bar type="danger">{{ err }}</tm-message-bar>
      }
      @if (ctx.selectedId() && loaded()) {
        @if (runs().length === 0) {
          <tm-empty-state header="No recoveries yet" icon="history"
                          description="Declare a recovery from a runbook of this IT service." />
        } @else {
          <mat-form-field class="dr__pick">
            <mat-label>Recovery run</mat-label>
            <mat-select [value]="runId() ?? ''" (selectionChange)="pick($event)">
              @for (r of runs(); track r.id) {
                <mat-option [value]="r.id">{{ runLabel(r) }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
        }
        @if (run(); as r) {
          <section class="dr__run" [attr.aria-label]="'Recovery run ' + r.runbookName">
            <div class="dr__run-head">
              <h2 class="tm-h4">{{ r.runbookName }}</h2>
              <tm-pill [variant]="r.status === 'active' ? 'information' : r.outcome === 'completed' ? 'success' : 'warning'">
                {{ r.status === 'active' ? 'Active' : r.outcome === 'completed' ? 'Closed, completed' : 'Closed, aborted' }}
              </tm-pill>
              <span class="tm-body-sm">{{ progress(r) }}</span>
              <button matButton type="button" (click)="evidence(r)"><mat-icon>attach_file</mat-icon>Evidence</button>
              @if (r.status === 'active') {
                <button matButton="outlined" type="button" (click)="close(r)">Close recovery</button>
              }
            </div>
            <table mat-table [dataSource]="r.steps" aria-label="Steps">
              <ng-container matColumnDef="phase">
                <th mat-header-cell *matHeaderCellDef scope="col">Phase</th>
                <td mat-cell *matCellDef="let s">{{ humanize(s.phase) }}</td>
              </ng-container>
              <ng-container matColumnDef="step">
                <th mat-header-cell *matHeaderCellDef scope="col">Step</th>
                <td mat-cell *matCellDef="let s">
                  <span class="tm-body-sbold">{{ s.title }}</span>
                  @if (s.instructions) { <p class="tm-body-sm">{{ s.instructions }}</p> }
                  @if (s.note) { <p class="tm-body-sm">Note: {{ s.note }}</p> }
                </td>
              </ng-container>
              <ng-container matColumnDef="role">
                <th mat-header-cell *matHeaderCellDef scope="col">Role</th>
                <td mat-cell *matCellDef="let s">{{ s.ownerRole || '–' }}</td>
              </ng-container>
              <ng-container matColumnDef="state">
                <th mat-header-cell *matHeaderCellDef scope="col">State</th>
                <td mat-cell *matCellDef="let s"><tm-pill [variant]="pillOf(s.state)">{{ humanize(s.state) }}</tm-pill></td>
              </ng-container>
              <ng-container matColumnDef="actions">
                <th mat-header-cell *matHeaderCellDef scope="col"><span class="dr__sr">Actions</span></th>
                <td mat-cell *matCellDef="let s" class="dr__actions">
                  <button matIconButton type="button" [attr.aria-label]="'Evidence of ' + s.title"
                          (click)="evidence(r, s)"><mat-icon>attach_file</mat-icon></button>
                  @if (r.status === 'active') {
                    @for (m of movesOf(s.state); track m.to) {
                      <button matButton="outlined" type="button" [disabled]="busy() !== null"
                              [attr.aria-busy]="busy() === s.id" (click)="move(r, s, m)"
                              [attr.aria-label]="m.label + ': ' + s.title">
                        @if (busy() === s.id) { <mat-spinner diameter="16" aria-hidden="true" /> }
                        {{ m.label }}
                      </button>
                    }
                  }
                </td>
              </ng-container>
              <tr mat-header-row *matHeaderRowDef="columns"></tr>
              <tr mat-row *matRowDef="let row; columns: columns"></tr>
            </table>
            @if (r.lessonsLearned) {
              <h3 class="tm-h5">Lessons learned</h3>
              <p class="tm-body-paragraph">{{ r.lessonsLearned }}</p>
            }
          </section>
        }
      }
    </section>
  `,
  styles: `
    .dr { display: flex; flex-direction: column; gap: var(--tm-space-30);
      padding: var(--tm-space-30) var(--tm-space-50); }
    .dr__sub { color: var(--mat-sys-on-surface-variant); }
    .dr__run { display: flex; flex-direction: column; gap: var(--tm-space-40); }
    .dr__run-head { display: flex; align-items: center; flex-wrap: wrap;
      gap: var(--tm-space-40); }
    .dr__actions { display: flex; gap: var(--tm-space-20); }
    .dr__pick { max-width: var(--tm-size-200); }
    .dr__sr { position: absolute; width: var(--tm-space-10); height: var(--tm-space-10); overflow: hidden; clip-path: inset(50%); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DrRunsPageComponent {
  readonly ctx = inject(DrContext);
  private readonly api = inject(DrApi);
  private readonly dialog = inject(MatDialog);
  private readonly toasts = inject(ToastService);

  readonly columns = ['phase', 'step', 'role', 'state', 'actions'];
  readonly moves = MOVES;
  readonly pill = PILL;
  pillOf(state: StepState) { return PILL[state]; }
  movesOf(state: StepState) { return MOVES[state]; }
  readonly humanize = humanize;
  readonly runs = signal<Run[]>([]);
  readonly runId = signal<string | null>(null);
  readonly loaded = signal(false);
  readonly error = signal<string | null>(null);
  /** Id of the step being moved. */
  readonly busy = signal<string | null>(null);
  readonly run = computed(() => this.runs().find(r => r.id === this.runId()) ?? null);

  constructor() {
    effect(() => {
      const id = this.ctx.selectedId();
      untracked(() => void this.reload(id));
    });
  }

  /** The evidence files of the whole run, or of one step. */
  evidence(r: Run, step?: RunStep): void {
    const service = this.ctx.selectedId();
    if (!service) return;
    const data: DrEvidenceData = {
      service, target: { kind: 'run', id: r.id }, stepId: step?.id, canWrite: true,
      title: step ? `${r.runbookName}, ${step.title}` : r.runbookName,
    };
    this.dialog.open(DrEvidenceDialogComponent, { data, width: '32rem', maxWidth: '95vw' });
  }

  runLabel(r: Run): string {
    const state = r.status === 'active' ? 'active' : r.outcome ?? 'closed';
    return `${r.runbookName}, ${new Date(r.declaredAt).toLocaleString()} (${state})`;
  }

  progress(r: Run): string {
    const done = r.steps.filter(s => s.state === 'done' || s.state === 'skipped').length;
    return `${done} of ${r.steps.length} steps done or skipped`;
  }

  pick(e: unknown): void {
    this.runId.set(fv.str(e) || null);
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
    const ref = this.dialog.open<DrFormDialogComponent, DrFormData, boolean>(DrFormDialogComponent, {
      data, width: '26rem', maxWidth: '95vw',
    });
    await firstValueFrom(ref.afterClosed());
    return answer;
  }
}
