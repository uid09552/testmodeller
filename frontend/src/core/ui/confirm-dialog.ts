import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogModule } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';

export interface ConfirmDialogData {
  title: string;
  message: string;
  action: string;
  /** A destructive action is drawn in the error colour. */
  danger: boolean;
}

/** The body of `ConfirmService`'s dialog. Closes with `true` for the action, `false` for Cancel. */
@Component({
  selector: 'tm-confirm-dialog',
  imports: [MatDialogModule, MatButtonModule],
  template: `
    <h2 mat-dialog-title>{{ data.title }}</h2>
    <mat-dialog-content>{{ data.message }}</mat-dialog-content>
    <mat-dialog-actions align="end">
      <!-- A destructive action does not get the first focus, so Enter does not delete by accident. -->
      <button matButton [mat-dialog-close]="false" type="button" [attr.cdkFocusInitial]="data.danger ? '' : null">Cancel</button>
      <button matButton="filled" [class.tm-danger]="data.danger" [mat-dialog-close]="true" [attr.cdkFocusInitial]="data.danger ? null : ''" type="button">
        {{ data.action }}
      </button>
    </mat-dialog-actions>
  `,
  styles: `
    .tm-danger {
      --mat-button-filled-container-color: var(--mat-sys-error);
      --mat-button-filled-label-text-color: var(--mat-sys-on-error);
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ConfirmDialogComponent {
  readonly data = inject<ConfirmDialogData>(MAT_DIALOG_DATA);
}
