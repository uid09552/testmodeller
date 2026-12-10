import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { fv } from './form-events';

export interface ReasonDialogData {
  title: string;
  message: string;
  label: string;
  action: string;
  /** One line instead of a text area (a name, a tag). */
  single?: boolean;
  /** Longest text; 2000 by default. */
  maxLength?: number;
}

/** The body of `ConfirmService.reason`: a required reason, closed with the trimmed text or `null`. */
@Component({
  selector: 'tm-reason-dialog',
  imports: [MatDialogModule, MatButtonModule, MatFormFieldModule, MatInputModule],
  template: `
    <h2 mat-dialog-title>{{ data.title }}</h2>
    <form (submit)="$event.preventDefault(); submit()">
      <mat-dialog-content>
        <p class="intro tm-body">{{ data.message }}</p>
        <mat-form-field class="field">
          <mat-label>{{ data.label }}</mat-label>
          @if (data.single) {
            <input matInput [attr.maxlength]="max" required cdkFocusInitial
              [value]="text()" (input)="text.set(fv.str($event))">
          } @else {
            <textarea matInput rows="3" [attr.maxlength]="max" required cdkFocusInitial
              [value]="text()" (input)="text.set(fv.str($event))"></textarea>
          }
          <mat-hint align="end">{{ text().length }} / {{ max }}</mat-hint>
        </mat-form-field>
      </mat-dialog-content>
      <mat-dialog-actions align="end">
        <button matButton [mat-dialog-close]="null" type="button">Cancel</button>
        <button matButton="filled" type="submit" [disabled]="!text().trim()">{{ data.action }}</button>
      </mat-dialog-actions>
    </form>
  `,
  styles: `
    .intro { margin: 0 0 var(--tm-space-50); }
    .field { width: 100%; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ReasonDialogComponent {
  readonly data = inject<ReasonDialogData>(MAT_DIALOG_DATA);
  private readonly ref = inject<MatDialogRef<ReasonDialogComponent, string | null>>(MatDialogRef);
  readonly fv = fv;
  readonly max = this.data.maxLength ?? 2000;
  readonly text = signal('');

  submit(): void {
    const reason = this.text().trim();
    if (reason) this.ref.close(reason);
  }
}
