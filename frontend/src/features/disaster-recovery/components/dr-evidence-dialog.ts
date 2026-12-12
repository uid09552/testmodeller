import { ChangeDetectionStrategy, Component, computed, inject, OnInit, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { DrApi, EvidenceFile, EvidenceTarget } from '../../../core/api/dr-api';
import { ConfirmService } from '../../../core/ui/confirm';
import { ToastService } from '../../../core/ui/toast';
import { MessageBarComponent } from '../../../shared/components/message-bar/message-bar';

/** What the dialog is opened with. */
export interface DrEvidenceData {
  service: string;
  target: { kind: EvidenceTarget; id: string };
  /** A step of the run; the dialog then lists the files of that step only. */
  stepId?: string;
  /** What the files belong to, for the title. */
  title: string;
  /** The user may add and delete (Editor). */
  canWrite: boolean;
}

/** Accepted by the server (ADR 0080); the picker only suggests, the server decides. */
const ACCEPT = '.png,.jpg,.jpeg,.gif,.webp,.pdf,.txt,.log,.md,.csv,.json';

/** Saves a blob under a name through a short-lived link. */
export function saveBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * Evidence files of a run (or one step of it), a DR test or an action item (FR-159, ADR 0080): add, download and
 * delete. Files are never shown inline; a download is the only way to open one.
 * See docs/specification/06-ui.md#disaster-recovery.
 */
@Component({
  selector: 'tm-dr-evidence-dialog',
  imports: [DatePipe, MatButtonModule, MatDialogModule, MatIconModule, MatProgressSpinnerModule, MessageBarComponent],
  template: `
    <h2 mat-dialog-title>Evidence: {{ data.title }}</h2>
    <mat-dialog-content>
      <p class="tm-body-sm hint">
        Screenshots, logs and reports (png, jpg, gif, webp, pdf, txt, log, md, csv, json), up to 5 MiB each. Never
        add secrets. Files are downloaded, not opened in the browser.
      </p>
      @if (error(); as e) { <tm-message-bar type="danger">{{ e }}</tm-message-bar> }
      @if (!loaded()) {
        <mat-spinner diameter="24" aria-label="Loading files" />
      } @else if (files().length === 0) {
        <p class="tm-body">No files yet.@if (data.canWrite) { Add a screenshot or a log that shows the result. }</p>
      } @else {
        <ul class="files" aria-label="Files">
          @for (f of files(); track f.id) {
            <li class="file">
              <mat-icon aria-hidden="true">{{ icon(f) }}</mat-icon>
              <span class="file__name">
                <span class="tm-body-sbold">{{ f.name }}</span>
                <span class="tm-body-sm">
                  {{ size(f) }} · {{ f.createdAt | date: 'medium' }}@if (f.uploadedBy) { · {{ f.uploadedBy }} }
                </span>
              </span>
              <button matIconButton type="button" [attr.aria-label]="'Download ' + f.name" (click)="download(f)">
                <mat-icon>download</mat-icon>
              </button>
              @if (data.canWrite) {
                <button matIconButton type="button" [attr.aria-label]="'Delete ' + f.name" (click)="remove(f)">
                  <mat-icon>delete</mat-icon>
                </button>
              }
            </li>
          }
        </ul>
      }
      <input #picker type="file" hidden [attr.accept]="accept" aria-label="Choose a file"
             (change)="add(picker)">
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button matButton type="button" mat-dialog-close>Close</button>
      @if (data.canWrite) {
        <button matButton="filled" type="button" [disabled]="busy()" [attr.aria-busy]="busy()"
                (click)="picker.click()">
          @if (busy()) { <mat-spinner diameter="16" aria-label="Uploading" /> } @else { <mat-icon>upload</mat-icon> }
          Add file
        </button>
      }
    </mat-dialog-actions>
  `,
  styles: `
    .hint { margin: 0 0 var(--tm-space-40); color: var(--mat-sys-on-surface-variant); }
    .files { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--tm-space-20); }
    .file { display: flex; align-items: center; gap: var(--tm-space-30); }
    .file__name { flex: 1; min-width: 0; display: flex; flex-direction: column; }
    .file__name > * { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    tm-message-bar { display: block; margin-bottom: var(--tm-space-40); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DrEvidenceDialogComponent implements OnInit {
  readonly data = inject<DrEvidenceData>(MAT_DIALOG_DATA);
  private readonly api = inject(DrApi);
  private readonly confirm = inject(ConfirmService);
  private readonly toast = inject(ToastService);

  readonly accept = ACCEPT;
  private readonly all = signal<EvidenceFile[]>([]);
  readonly files = computed(() =>
    this.data.stepId ? this.all().filter(f => f.stepId === this.data.stepId) : this.all());
  readonly loaded = signal(false);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);

  ngOnInit(): void {
    void this.load();
  }

  private async load(): Promise<void> {
    try {
      this.all.set(await this.api.listEvidence(this.data.service, this.data.target));
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : String(e));
    } finally {
      this.loaded.set(true);
    }
  }

  icon(f: EvidenceFile): string {
    if (f.contentType.startsWith('image/')) return 'image';
    return f.contentType === 'application/pdf' ? 'picture_as_pdf' : 'description';
  }

  size(f: EvidenceFile): string {
    return f.sizeBytes < 1024 * 1024
      ? `${Math.max(1, Math.round(f.sizeBytes / 1024))} KiB`
      : `${(f.sizeBytes / 1024 / 1024).toFixed(1)} MiB`;
  }

  async add(picker: HTMLInputElement): Promise<void> {
    const file = picker.files?.[0];
    picker.value = '';
    if (!file || this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      const saved = await this.api.uploadEvidence(
        this.data.service, { ...this.data.target, stepId: this.data.stepId }, file);
      this.all.update(a => [...a, saved]);
      this.toast.show({ message: `${saved.name} added.`, type: 'success' });
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : String(e));
    } finally {
      this.busy.set(false);
    }
  }

  async download(f: EvidenceFile): Promise<void> {
    try {
      saveBlob(await this.api.downloadEvidence(this.data.service, f.id), f.name);
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : String(e));
    }
  }

  async remove(f: EvidenceFile): Promise<void> {
    const ok = await this.confirm.danger(
      'Delete this file?', `${f.name} is removed from the plan. This cannot be undone.`, 'Delete');
    if (!ok) return;
    try {
      await this.api.deleteEvidence(this.data.service, f.id);
      this.all.update(a => a.filter(x => x.id !== f.id));
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : String(e));
    }
  }
}
