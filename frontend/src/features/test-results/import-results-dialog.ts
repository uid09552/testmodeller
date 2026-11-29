import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSelectModule } from '@angular/material/select';
import { ApiError } from '../../core/api/api-error';
import {
  formatFromName, ImportReport, MAX_RESULT_FILE_BYTES, ResultFormat, TestResultsApi,
} from '../../core/api/test-results-api';
import { fv } from '../../core/ui/form-events';
import { MessageBarComponent } from '../../shared/components/message-bar/message-bar';

/** What the dialog is opened with. */
export interface ImportResultsDialogData {
  projects: { id: string; name: string }[];
  /** Preselected project; the first one otherwise. */
  projectId: string | null;
  /** Results were recorded; the caller reloads. The dialog stays open to show the report. */
  imported: (report: ImportReport) => void;
}

/**
 * Imports a JUnit XML or Cucumber JSON result file into a project (FR-050):
 * pick a file, preview the matching (dry run), then import. See
 * docs/specification/06-ui.md#test-results.
 */
@Component({
  selector: 'tm-import-results-dialog',
  imports: [
    MatButtonModule, MatDialogModule, MatFormFieldModule, MatIconModule, MatProgressSpinnerModule, MatSelectModule,
    MessageBarComponent,
  ],
  templateUrl: './import-results-dialog.html',
  styleUrl: './import-results-dialog.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ImportResultsDialogComponent {
  private readonly api = inject(TestResultsApi);
  private readonly ref = inject<MatDialogRef<ImportResultsDialogComponent>>(MatDialogRef);

  readonly data = inject<ImportResultsDialogData>(MAT_DIALOG_DATA);
  readonly projects = signal(this.data.projects);

  private readonly chosenProject = signal<string | null>(null);
  readonly project = computed(() =>
    this.chosenProject() ?? this.data.projectId ?? this.projects()[0]?.id ?? null);
  readonly format = signal<ResultFormat>('junit');
  readonly file = signal<File | null>(null);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly report = signal<ImportReport | null>(null);

  readonly canSend = computed(() => !!this.project() && !!this.file() && !this.busy());

  setProject(e: unknown): void {
    const id = fv.str(e);
    if (this.projects().some(p => p.id === id)) this.chosenProject.set(id);
    this.report.set(null);
  }

  setFormat(e: unknown): void {
    const f = fv.str(e);
    if (f === 'junit' || f === 'cucumber') this.format.set(f);
    this.report.set(null);
  }

  /** From the file input's `change`. */
  pickFiles(e: Event): void {
    this.pickFile((e.target as HTMLInputElement).files?.[0] ?? null);
  }

  pickFile(f: File | null): void {
    this.report.set(null);
    this.error.set(null);
    if (f && f.size > MAX_RESULT_FILE_BYTES) {
      this.file.set(null);
      this.error.set('The file is larger than 10 MB.');
      return;
    }
    this.file.set(f);
    const guessed = f ? formatFromName(f.name) : null;
    if (guessed) this.format.set(guessed);
  }

  preview(): Promise<void> { return this.send(true); }
  run(): Promise<void> { return this.send(false); }

  private async send(dryRun: boolean): Promise<void> {
    const project = this.project();
    const file = this.file();
    if (!project || !file) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      const report = await this.api.import(project, this.format(), file, dryRun);
      this.report.set(report);
      if (!dryRun && report.recorded > 0) this.data.imported(report);
    } catch (e) {
      this.report.set(null);
      this.error.set(e instanceof ApiError ? e.message : 'The file could not be imported.');
    } finally {
      this.busy.set(false);
    }
  }

  close(): void { this.ref.close(); }
}
