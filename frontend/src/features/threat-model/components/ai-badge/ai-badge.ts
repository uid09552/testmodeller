import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { IxModule } from '@siemens/ix-angular';
import { iconAi } from '@siemens/ix-icons/icons';

/**
 * Marks an entity that came from an accepted AI proposal, with the model id
 * as its tooltip. Icon and text, so it reads without colour.
 */
@Component({
  selector: 'tm-ai-badge',
  imports: [IxModule],
  template: `@if (origin() === 'ai') {
    <ix-pill class="ai-badge" variant="information" [outline]="true" [icon]="icon" [attr.title]="tip()">AI</ix-pill>
  }`,
  styles: `.ai-badge { margin-inline-start: var(--si-sys-sizing-spacing-x-20); }`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AiBadgeComponent {
  readonly icon = iconAi;
  readonly origin = input<string | null | undefined>(null);
  readonly source = input<string | null | undefined>(null);
  readonly tip = computed(() => `Proposed by ${this.source() || 'the AI assistant'}; accepted by an analyst`);
}
