import { inject, Injectable } from '@angular/core';
import { MatSnackBar } from '@angular/material/snack-bar';

export type ToastType = 'success' | 'error' | 'warning' | 'info';

export interface ToastConfig {
  message: string;
  /** Errors and warnings stay longer; the type is also spoken, so status is never colour-only. */
  type?: ToastType;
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
    this.snack.open(PREFIX[type] + config.message, 'Dismiss', {
      duration: type === 'error' || type === 'warning' ? 10000 : 5000,
      panelClass: ['tm-toast', `tm-toast--${type}`],
      politeness: type === 'error' ? 'assertive' : 'polite',
    });
  }
}
