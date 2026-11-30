import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

/** How far a page or stage is: done (green, filled), started (yellow, half dark and half light), open (hollow). */
export type DotState = 'done' | 'started' | 'open';

const TEXT: Record<DotState, string> = { done: 'done', started: 'in progress', open: 'not started' };

/**
 * The status circle inside a tab or button: `<tm-state-dot [state]="'done'" />`. The state is never colour only:
 * a solid circle is done, a half-and-half one is in progress, a hollow one is open, and the state is also a
 * visually hidden word for screen readers.
 */
@Component({
  selector: 'tm-state-dot',
  template: `<span class="dot__sr"> ({{ text() }})</span>`,
  styles: `
    :host {
      display: inline-block;
      flex: none;
      width: var(--tm-space-50);
      height: var(--tm-space-50);
      box-sizing: border-box;
      border-radius: 50%;
      border: var(--tm-border-selected) solid var(--mat-sys-outline);
      vertical-align: middle;
    }
    :host(.dot--done) { background: var(--tm-success); border-color: var(--tm-success); }
    :host(.dot--started) {
      border-color: var(--tm-caution);
      background: linear-gradient(90deg, var(--tm-caution) 50%, var(--tm-caution-container) 50%);
    }
    .dot__sr { position: absolute; width: var(--tm-space-10); height: var(--tm-space-10); overflow: hidden;
      clip-path: inset(50%); white-space: nowrap; }
  `,
  host: { '[class]': '"dot--" + state()' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StateDotComponent {
  readonly state = input.required<DotState>();
  readonly text = computed(() => TEXT[this.state()]);
}
