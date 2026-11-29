import { Injectable, signal } from '@angular/core';

/** Whether the left drawer (the Explorer tree) is open. The top bar's menu button toggles it. */
@Injectable({ providedIn: 'root' })
export class NavState {
  readonly open = signal(true);
  toggle(): void { this.open.update(o => !o); }
}
