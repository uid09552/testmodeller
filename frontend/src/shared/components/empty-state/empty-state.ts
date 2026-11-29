import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';

/**
 * An empty screen or panel: icon, a header that says what is missing, a line that says what to do,
 * and the action(s) projected in: `<tm-empty-state header="No test cases yet" description="…"> <button …/> </tm-empty-state>`.
 */
@Component({
  selector: 'tm-empty-state',
  imports: [MatIconModule],
  template: `
    <mat-icon class="empty__icon" aria-hidden="true">{{ icon() }}</mat-icon>
    <h2 class="tm-h5">{{ header() }}</h2>
    @if (description()) { <p class="tm-body empty__text">{{ description() }}</p> }
    <div class="empty__actions"><ng-content /></div>
  `,
  styles: `
    :host { display: flex; flex-direction: column; align-items: center; gap: var(--tm-space-30); padding: var(--tm-space-90) var(--tm-space-50); text-align: center; }
    .empty__icon { font-size: 3rem; width: 3rem; height: 3rem; color: var(--mat-sys-on-surface-variant); }
    .empty__text { color: var(--mat-sys-on-surface-variant); max-width: 40ch; }
    .empty__actions { display: flex; gap: var(--tm-space-30); }
    .empty__actions:empty { display: none; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class EmptyStateComponent {
  readonly header = input.required<string>();
  readonly description = input<string>('');
  /** A Material Symbols icon name. */
  readonly icon = input<string>('inbox');
}
