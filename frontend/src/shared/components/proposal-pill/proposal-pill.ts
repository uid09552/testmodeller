import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { StatusPillComponent } from '../status-pill/status-pill';

export type ProposalState = 'pending' | 'working' | 'accepted' | 'rejected';

/**
 * The status pill of an AI proposal card. A proposal is shown as *Proposal*
 * (information family) until the user accepts or rejects it (AGENTS.md rule 8);
 * the state is always text, with an icon, never colour alone.
 */
@Component({
  selector: 'tm-proposal-pill',
  imports: [StatusPillComponent],
  template: `<tm-pill [variant]="view().variant" [icon]="view().icon">{{ view().text }}</tm-pill>`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ProposalPillComponent {
  readonly state = input.required<ProposalState>();

  readonly view = computed(() => {
    switch (this.state()) {
      case 'accepted': return { variant: 'success' as const, icon: 'check_circle', text: 'Accepted' };
      case 'rejected': return { variant: 'neutral' as const, icon: 'cancel', text: 'Rejected' };
      default: return { variant: 'information' as const, icon: '', text: 'Proposal' };
    }
  });
}
