import { Injectable, signal } from '@angular/core';

/** Whether the side navigation (with the project tree) is open. The top bar toggles it. */
@Injectable({ providedIn: 'root' })
export class NavState {
  readonly open = signal(true);
  toggle(): void { this.open.update(o => !o); }
}
