import { inject, Injectable } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { firstValueFrom } from 'rxjs';
import { ConfirmDialogComponent } from './confirm-dialog';
import { ReasonDialogComponent } from './reason-dialog';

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

  /**
   * Asks for a reason before an action (e.g. dismissing threats), instead of the browser's `prompt()`.
   * Resolves the trimmed reason, or `null` when the user cancels.
   */
  async reason(title: string, message: string, action: string, label = 'Reason'): Promise<string | null> {
    const ref = this.dialog.open(ReasonDialogComponent, {
      data: { title, message, label, action },
      width: '28rem',
    });
    const r = await firstValueFrom(ref.afterClosed(), { defaultValue: null });
    return typeof r === 'string' && r.trim() ? r.trim() : null;
  }

  /** Asks for one line of text (a tag, a name). Resolves the trimmed text, or `null` when the user cancels. */
  async text(title: string, message: string, action: string, label: string, maxLength = 100): Promise<string | null> {
    const ref = this.dialog.open(ReasonDialogComponent, {
      data: { title, message, label, action, single: true, maxLength },
      width: '24rem',
    });
    const r = await firstValueFrom(ref.afterClosed(), { defaultValue: null });
    return typeof r === 'string' && r.trim() ? r.trim() : null;
  }

  private async open(danger: boolean, title: string, message: string, action: string): Promise<boolean> {
    const ref = this.dialog.open(ConfirmDialogComponent, {
      data: { title, message, action, danger },
      role: danger ? 'alertdialog' : 'dialog',
      width: '24rem',
    });
    return (await firstValueFrom(ref.afterClosed(), { defaultValue: false })) === true;
  }
}
