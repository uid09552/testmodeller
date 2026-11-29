import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { StatusPillComponent } from '../../../../shared/components/status-pill/status-pill';

/**
 * Marks an entity that came from an accepted AI proposal, with the model id
 * as its tooltip. Icon and text, so it reads without colour.
 */
@Component({
  selector: 'tm-ai-badge',
  imports: [StatusPillComponent],
  template: `@if (origin() === 'ai') {
    <tm-pill class="ai-badge" variant="information" [outline]="true" icon="auto_awesome" [attr.title]="tip()">AI</tm-pill>
  }`,
  styles: `.ai-badge { margin-inline-start: var(--tm-space-20); }`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AiBadgeComponent {
  readonly origin = input<string | null | undefined>(null);
  readonly source = input<string | null | undefined>(null);
  readonly tip = computed(() => `Proposed by ${this.source() || 'the AI assistant'}; accepted by an analyst`);
}
