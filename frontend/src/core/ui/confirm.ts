import { inject, Injectable } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { firstValueFrom } from 'rxjs';
import { ConfirmDialogComponent } from './confirm-dialog';

/**
 * Asks before a destructive action with a Material dialog (DESIGN.md → Dialogs),
 * instead of the browser's `confirm()`. Resolves `true` only when the user chooses
 * the action; closing the dialog or Cancel is `false`.
 */
@Injectable({ providedIn: 'root' })
export class ConfirmService {
  private readonly dialog = inject(MatDialog);

  /** A neutral confirmation: Cancel on the left, the action on the right. */
  ask(title: string, message: string, action: string): Promise<boolean> {
    return this.open(false, title, message, action);
  }

  danger(title: string, message: string, action = 'Delete'): Promise<boolean> {
    return this.open(true, title, message, action);
  }

  private async open(danger: boolean, title: string, message: string, action: string): Promise<boolean> {
    const ref = this.dialog.open(ConfirmDialogComponent, {
      data: { title, message, action, danger },
      role: danger ? 'alertdialog' : 'dialog',
      width: '28rem',
    });
    return (await firstValueFrom(ref.afterClosed(), { defaultValue: false })) === true;
  }
}
