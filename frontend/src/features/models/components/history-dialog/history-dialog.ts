import { ChangeDetectionStrategy, Component, inject, OnInit, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { ApiError } from '../../../../core/api/api-error';
import { ModelComparison, ModelVersion, OrgApi } from '../../../../core/api/org-api';
import { ConfirmService } from '../../../../core/ui/confirm';
import { MessageBarComponent } from '../../../../shared/components/message-bar/message-bar';
import { StatusPillComponent } from '../../../../shared/components/status-pill/status-pill';

/** What the dialog is opened with. */
export interface HistoryDialogData {
  modelId: string;
  modelName: string;
}

/** `restored` is true when a version was restored: the editor reloads the model. */
export interface HistoryDialogResult { restored: boolean }

/** One line of the comparison list. */
export interface DiffLine { kind: 'added' | 'removed' | 'changed'; text: string }

/** The comparison as readable lines: states, transitions, variables and the model's own fields. */
export function diffLines(c: ModelComparison): DiffLine[] {
  const lines: DiffLine[] = [];
  const kinds = [
    ['State', c.states, (s: { name: string }) => `'${s.name}'`],
    ['Transition', c.transitions, (t: { event: string }) => `'${t.event}'`],
    ['Variable', c.variables, (v: { name: string }) => `'${v.name}'`],
  ] as const;
  for (const [what, d, name] of kinds) {
    const diff = d as ModelComparison['states'];
    for (const x of diff.added) lines.push({ kind: 'added', text: `${what} ${name(x as never)} added` });
    for (const x of diff.removed) lines.push({ kind: 'removed', text: `${what} ${name(x as never)} removed` });
    for (const x of diff.changed) {
      lines.push({ kind: 'changed', text: `${what} ${name(x.after as never)} changed: ${x.fields.join(', ')}` });
    }
  }
  if (c.meta.fields.length) lines.unshift({ kind: 'changed', text: `Model changed: ${c.meta.fields.join(', ')}` });
  return lines;
}

/**
 * Version history of a model (FR-014): the versions, a comparison of one with the current
 * model, and restore (which becomes a new version).
 */
@Component({
  selector: 'tm-history-dialog',
  imports: [DatePipe, MatButtonModule, MatDialogModule, MatProgressSpinnerModule, MessageBarComponent, StatusPillComponent],
  templateUrl: './history-dialog.html',
  styleUrl: './history-dialog.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HistoryDialogComponent implements OnInit {
  private readonly ref = inject<MatDialogRef<HistoryDialogComponent, HistoryDialogResult | null>>(MatDialogRef);
  private readonly api = inject(OrgApi);
  private readonly confirmer = inject(ConfirmService);

  readonly data = inject<HistoryDialogData>(MAT_DIALOG_DATA);
  readonly versions = signal<ModelVersion[]>([]);
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  /** The version being compared with the current model, and the lines of the comparison. */
  readonly comparing = signal<number | null>(null);
  readonly lines = signal<DiffLine[] | null>(null);
  readonly busy = signal(false);

  async ngOnInit(): Promise<void> {
    try {
      this.versions.set(await this.api.modelVersions(this.data.modelId));
    } catch (e) {
      this.error.set(this.message(e, 'The history could not be loaded.'));
    } finally {
      this.loading.set(false);
    }
  }

  async compare(version: number): Promise<void> {
    this.error.set(null);
    this.comparing.set(version);
    this.lines.set(null);
    try {
      this.lines.set(diffLines(await this.api.compareVersions(this.data.modelId, version)));
    } catch (e) {
      this.error.set(this.message(e, 'The versions could not be compared.'));
    }
  }

  async restore(version: number): Promise<void> {
    const ok = await this.confirmer.danger(
      `Restore version ${version}?`,
      'The model becomes what it was in that version. The current state stays in the history as its own version.',
      'Restore',
    );
    if (!ok) return;
    this.busy.set(true);
    try {
      await this.api.restoreVersion(this.data.modelId, version);
      this.ref.close({ restored: true });
    } catch (e) {
      this.error.set(this.message(e, 'The version could not be restored.'));
    } finally {
      this.busy.set(false);
    }
  }

  close(): void {
    this.ref.close();
  }

  private message(e: unknown, fallback: string): string {
    return e instanceof ApiError ? e.message : fallback;
  }
}
