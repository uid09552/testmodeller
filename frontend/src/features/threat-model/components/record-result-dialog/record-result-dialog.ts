import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSelectModule } from '@angular/material/select';
import { SecurityTestOutcome } from '../../../../core/api/threat-model-api';
import { fv } from '../../../../core/ui/form-events';
import { MessageBarComponent } from '../../../../shared/components/message-bar/message-bar';
import { errorMessage } from '../../state/threat-model.store';
import { label } from '../../state/threat-model-view';

/** What the dialog is opened with. `save` stores the result and rejects with the reason. */
export interface RecordResultDialogData {
  heading: string;
  save: (outcome: SecurityTestOutcome, note: string | undefined) => Promise<unknown>;
}

/** "Record result" of a security test (FR-075): an outcome and an optional note. Closes with `true` once recorded. */
@Component({
  selector: 'tm-record-result-dialog',
  imports: [
    MatButtonModule, MatDialogModule, MatFormFieldModule, MatInputModule, MatProgressSpinnerModule,
    MatSelectModule, MessageBarComponent,
  ],
  template: `
    <h2 mat-dialog-title>Result of {{ data.heading }}</h2>
    <mat-dialog-content>
      <div class="rec">
        <mat-form-field>
          <mat-label>Outcome</mat-label>
          <mat-select [value]="outcome()" (selectionChange)="setOutcome($event)">
            @for (o of outcomes; track o) {
              <mat-option [value]="o">{{ label(o) }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
        <mat-form-field>
          <mat-label>Note</mat-label>
          <input matInput maxlength="2000" [value]="note()" (input)="setNote($event)">
          <mat-hint>Optional.</mat-hint>
        </mat-form-field>
        @if (error(); as err) {
          <tm-message-bar type="danger">{{ err }}</tm-message-bar>
        }
      </div>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button matButton="outlined" type="button" (click)="cancel()">Cancel</button>
      <button matButton="filled" type="button" [disabled]="busy()" [attr.aria-busy]="busy()" (click)="record()">
        @if (busy()) { <mat-spinner diameter="16" aria-label="Recording" /> }
        Record
      </button>
    </mat-dialog-actions>
  `,
  styles: `
    .rec { display: flex; flex-direction: column; gap: var(--tm-space-40); padding-top: var(--tm-space-20); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RecordResultDialogComponent {
  private readonly ref = inject<MatDialogRef<RecordResultDialogComponent, boolean>>(MatDialogRef);
  readonly data = inject<RecordResultDialogData>(MAT_DIALOG_DATA);
  readonly outcomes: SecurityTestOutcome[] = ['passed', 'failed', 'not-run'];
  readonly label = label;
  readonly outcome = signal<SecurityTestOutcome>('passed');
  readonly note = signal('');
  readonly error = signal<string | null>(null);
  readonly busy = signal(false);

  setOutcome(e: unknown): void {
    const o = fv.str(e) as SecurityTestOutcome;
    if (this.outcomes.includes(o)) this.outcome.set(o);
  }

  setNote(e: unknown): void {
    this.note.set(fv.str(e));
  }

  async record(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      await this.data.save(this.outcome(), this.note().trim() || undefined);
      this.ref.close(true);
    } catch (e) {
      this.error.set(errorMessage(e));
    } finally {
      this.busy.set(false);
    }
  }

  cancel(): void {
    this.ref.close(false);
  }
}
