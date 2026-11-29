import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { NewItemKind } from '../../state/explorer.store';

/** What the dialog is opened with. */
export interface NewItemDialogData { kind: NewItemKind }

/**
 * Asks for the name of a new project, component, feature or model (06-ui.md → Explorer).
 * Closes with the trimmed name; cancelling dismisses it. An empty name is refused on
 * submit and says what to do.
 */
@Component({
  selector: 'tm-new-item-dialog',
  imports: [ReactiveFormsModule, MatButtonModule, MatDialogModule, MatFormFieldModule, MatInputModule],
  template: `
    <h2 mat-dialog-title>New {{ kind }}</h2>
    <mat-dialog-content>
      <mat-form-field class="name-field">
        <mat-label>Name of the {{ kind }}</mat-label>
        <input matInput required [formControl]="name" [placeholder]="'Enter a ' + kind + ' name'"
               (keydown.enter)="create()" />
        @if (hint) { <mat-hint>{{ hint }}</mat-hint> }
        <mat-error>Enter a name to create the {{ kind }}.</mat-error>
      </mat-form-field>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button matButton="outlined" type="button" (click)="cancel()">Cancel</button>
      <button matButton="filled" type="button" (click)="create()">Create {{ kind }}</button>
    </mat-dialog-actions>
  `,
  styles: `.name-field { width: 100%; }`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NewItemDialogComponent {
  private readonly ref = inject<MatDialogRef<NewItemDialogComponent, string>>(MatDialogRef);
  private readonly data = inject<NewItemDialogData | null>(MAT_DIALOG_DATA, { optional: true });
  readonly kind: NewItemKind = this.data?.kind ?? 'project';
  /** Models open on an empty canvas; the other kinds need no hint. */
  readonly hint = this.kind === 'model' ? 'Opens on an empty canvas. No template is applied.' : '';
  /** Blank names are invalid; the error shows once the user tried to submit. */
  readonly name = new FormControl('', {
    nonNullable: true,
    validators: [c => (String(c.value ?? '').trim() ? null : { required: true })],
  });

  create(): void {
    const name = this.name.value.trim();
    if (!name) { this.name.markAsTouched(); this.name.updateValueAndValidity(); return; }
    this.ref.close(name);
  }

  cancel(): void { this.ref.close(); }
}
