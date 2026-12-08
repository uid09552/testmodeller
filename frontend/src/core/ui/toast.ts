import { inject, Injectable } from '@angular/core';
import { MatSnackBar } from '@angular/material/snack-bar';

export type ToastType = 'success' | 'error' | 'warning' | 'info';

export interface ToastConfig {
  message: string;
  /** Errors and warnings stay longer; the type is also spoken, so status is never colour-only. */
  type?: ToastType;
  /** An action next to the message, for example *Undo*; it replaces Dismiss and the toast stays until a choice. */
  action?: { label: string; run: () => void };
}

const PREFIX: Record<ToastType, string> = { success: '', error: 'Error: ', warning: 'Warning: ', info: '' };

/**
 * Transient feedback (DESIGN.md → Feedback): a Material snack bar with a Dismiss action.
 * The type is carried by a text prefix and a CSS class (`tm-toast--error`), never by colour alone.
 */
@Injectable({ providedIn: 'root' })
export class ToastService {
  private readonly snack = inject(MatSnackBar);

  show(config: ToastConfig): void {
    const type = config.type ?? 'info';
    const ref = this.snack.open(PREFIX[type] + config.message, config.action?.label ?? 'Dismiss', {
      // An error stays until it is dismissed (it must be read), the others go by themselves.
      duration: type === 'error' || config.action ? 0 : type === 'warning' ? 10000 : 5000,
      panelClass: ['tm-toast', `tm-toast--${type}`],
      politeness: type === 'error' ? 'assertive' : 'polite',
    });
    if (config.action) ref.onAction().subscribe(() => config.action!.run());
  }
}
