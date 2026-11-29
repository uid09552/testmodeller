import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { IxModule } from '@siemens/ix-angular';
import { iconCancelled, iconSuccess } from '@siemens/ix-icons/icons';

export type ProposalState = 'pending' | 'working' | 'accepted' | 'rejected';

/**
 * The status pill of an AI proposal card. A proposal is shown as *Proposal*
 * (information family) until the user accepts or rejects it (AGENTS.md rule 8);
 * the state is always text, with an icon, never colour alone.
 */
@Component({
  selector: 'tm-proposal-pill',
  imports: [IxModule],
  template: `<ix-pill [variant]="view().variant" [icon]="view().icon">{{ view().text }}</ix-pill>`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ProposalPillComponent {
  readonly state = input.required<ProposalState>();

  readonly view = computed(() => {
    switch (this.state()) {
      case 'accepted': return { variant: 'success' as const, icon: iconSuccess, text: 'Accepted' };
      case 'rejected': return { variant: 'neutral' as const, icon: iconCancelled, text: 'Rejected' };
      default: return { variant: 'information' as const, icon: undefined, text: 'Proposal' };
    }
  });
}
