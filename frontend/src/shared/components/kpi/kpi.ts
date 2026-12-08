import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';

/** A key figure: `<tm-kpi label="Open threats" [value]="n" state="warning" />`. */
@Component({
  selector: 'tm-kpi',
  imports: [MatIconModule],
  template: `
    <span class="tm-body-sm kpi__label">
      {{ label() }}
      @if (state() === 'warning') { <mat-icon class="kpi__icon" aria-hidden="true">warning</mat-icon> }
      @if (state() === 'alarm') { <mat-icon class="kpi__icon" aria-hidden="true">error</mat-icon> }
    </span>
    <span class="kpi__value">{{ value() }}@if (unit()) { <span class="tm-body-sm"> {{ unit() }}</span> }</span>
    @if (state() === 'warning' || state() === 'alarm') { <span class="sr-only"> (needs attention)</span> }
  `,
  styles: `
    :host {
      display: flex; flex-direction: column; gap: var(--tm-space-10);
      padding: var(--tm-space-40) var(--tm-space-50);
      min-width: 0; height: 100%; box-sizing: border-box;
      background: var(--mat-sys-surface-container-low);
      border: var(--tm-border-default) solid var(--mat-sys-outline-variant);
      border-radius: var(--mat-sys-corner-medium);
    }
    .kpi__label { color: var(--mat-sys-on-surface-variant); display: inline-flex; align-items: center; gap: var(--tm-space-20); }
    :host(.kpi--warning) .kpi__icon { color: var(--tm-warning); }
    :host(.kpi--alarm) .kpi__icon { color: var(--mat-sys-error); }
    .kpi__value { font: var(--mat-sys-headline-small); font-variant-numeric: tabular-nums; }
    :host(.kpi--warning) { border-color: var(--tm-warning); }
    :host(.kpi--warning) .kpi__value { color: var(--tm-warning); }
    :host(.kpi--success) .kpi__value { color: var(--tm-success); }
    :host(.kpi--alarm) { border-color: var(--mat-sys-error); }
    :host(.kpi--alarm) .kpi__value { color: var(--mat-sys-error); }
  `,
  host: { '[class]': '"kpi kpi--" + state()' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class KpiComponent {
  readonly label = input.required<string>();
  readonly value = input<string | number | null>('');
  readonly unit = input<string>('');
  /** `neutral` (default), `success`, `warning` or `alarm`. A state also adds screen-reader text. */
  readonly state = input<'neutral' | 'success' | 'warning' | 'alarm'>('neutral');
}
