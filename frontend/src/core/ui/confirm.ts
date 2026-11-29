import { inject, Injectable } from '@angular/core';
import { MessageService } from '@siemens/ix-angular';

/**
 * Asks before a destructive action with an iX danger message (DESIGN.md →
 * Buttons), instead of the browser's `confirm()`. Resolves `true` only when
 * the user chooses the action; closing the dialog or Cancel is `false`.
 */
@Injectable({ providedIn: 'root' })
export class ConfirmService {
  private readonly messages = inject(MessageService);

  /** A neutral confirmation (information message): Cancel on the left, the action on the right. */
  ask(title: string, message: string, action: string): Promise<boolean> {
    return this.open('information', title, message, action);
  }

  danger(title: string, message: string, action = 'Delete'): Promise<boolean> {
    return this.open('danger', title, message, action);
  }

  private open(kind: 'danger' | 'information', title: string, message: string, action: string): Promise<boolean> {
    return new Promise(resolve => {
      void this.messages[kind](title, message, action, 'Cancel', 'confirm', 'cancel')
        .then(event => event.once(result => resolve(result.payload === 'confirm')));
    });
  }
}
