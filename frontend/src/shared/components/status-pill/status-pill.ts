import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';

/** Status families (DESIGN.md → Status colours). Never the only carrier of meaning: add text or an icon. */
export type PillVariant = 'success' | 'danger' | 'warning' | 'caution' | 'information' | 'neutral' | 'accent';

/**
 * A static status label: `<tm-pill variant="success" icon="check_circle">Passed</tm-pill>`.
 * Material has no non-interactive status chip, so this is the one hand-built label; it is
 * styled only with Material and `--tm-*` tokens.
 */
@Component({
  selector: 'tm-pill',
  imports: [MatIconModule],
  template: `
    @if (icon()) { <mat-icon aria-hidden="true">{{ icon() }}</mat-icon> }
    <span><ng-content /></span>
  `,
  styleUrl: './status-pill.scss',
  host: { '[class]': '"pill pill--" + variant() + (outline() ? " pill--outline" : "")' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StatusPillComponent {
  readonly variant = input<PillVariant | string>('neutral');
  /** A Material Symbols icon name. */
  readonly icon = input<string>('');
  readonly outline = input<boolean>(false);
}
