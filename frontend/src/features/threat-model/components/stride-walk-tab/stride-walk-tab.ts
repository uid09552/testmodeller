import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatListModule } from '@angular/material/list';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatStepperModule } from '@angular/material/stepper';
import { ConfirmService } from '../../../../core/ui/confirm';
import { EmptyStateComponent } from '../../../../shared/components/empty-state/empty-state';
import { MessageBarComponent } from '../../../../shared/components/message-bar/message-bar';
import { StrideWalkFlow, StrideWalkStep } from '../../../../core/api/threat-model-api';
import { errorMessage, ThreatModelStore } from '../../state/threat-model.store';
import { humanize, label } from '../../state/threat-model-view';
import { WorkspaceNav } from '../../state/workspace-nav';

const STATE_TEXT: Record<string, string> = {
  'not-considered': 'Not considered', candidate: 'Candidate', open: 'Open', mitigated: 'Mitigated',
  'not-applicable': 'Not applicable', considered: 'Considered, no threat',
};
const STATE_ICON: Record<string, string> = {
  'not-considered': 'radio_button_unchecked', candidate: 'help', open: 'bolt', mitigated: 'verified_user',
  'not-applicable': 'block', considered: 'task_alt',
};

/**
 * STRIDE per interaction (ADR 0050): the data flows, boundary crossings first, each walked through category
 * by category with a question. A step ends in a threat, "not applicable" with a reason, or "considered, no threat".
 */
@Component({
  selector: 'tm-stride-walk-tab',
  imports: [
    MatButtonModule, MatIconModule, MatListModule, MatProgressBarModule, MatStepperModule, EmptyStateComponent,
    MessageBarComponent,
  ],
  templateUrl: './stride-walk-tab.html',
  styleUrls: ['../tm-shared.scss', './stride-walk-tab.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StrideWalkTabComponent {
  readonly store = inject(ThreatModelStore);
  readonly nav = inject(WorkspaceNav);
  private readonly confirmer = inject(ConfirmService);

  readonly label = label;
  readonly humanize = humanize;

  /** The catalogue name of the protocol a walkthrough flow carries (the server sends its key). */
  protocolName(f: StrideWalkFlow): string {
    const key = f.protocol ?? '';
    return this.store.protocols().find(p => p.key === key)?.name ?? (key === 'custom' ? 'Custom' : key);
  }

  /**
   * A protocol-specific question for a step (ADR 0067): what the protocol itself does or does not give on this
   * flow. Only shown for the flows and categories it matters for.
   */
  protocolPrompt(f: StrideWalkFlow, s: StrideWalkStep): string | null {
    const p = this.store.protocols().find(x => x.key === f.protocol);
    if (!p) return null;
    const where = f.crossesBoundary ? ' across a trust boundary' : '';
    if (!p.encrypts && (s.category === 'information-disclosure' || s.category === 'tampering')) {
      return `${p.name}${where}: the protocol does not encrypt. Is the content protected some other way?`;
    }
    if (p.admin && s.category === 'elevation-of-privilege') {
      return `${p.name} gives administrative access${where}. Who can reach it, and how is it restricted?`;
    }
    if (!p.authenticates && s.category === 'spoofing') {
      return `${p.name}${where}: the protocol does not authenticate by itself. How are the parties identified?`;
    }
    return null;
  }
  readonly stateText = STATE_TEXT;
  readonly stateIcon = STATE_ICON;
  readonly error = signal<string | null>(null);
  private readonly pick = signal<string | null>(null);

  readonly walk = this.store.strideWalk;
  /** The flow shown: the one picked, else the first that is not reviewed, else the first. */
  readonly current = computed<StrideWalkFlow | null>(() => {
    const flows = this.walk()?.flows ?? [];
    return flows.find(f => f.id === this.pick()) ?? flows.find(f => !f.reviewed) ?? flows[0] ?? null;
  });
  readonly percent = computed(() => {
    const w = this.walk();
    return w && w.flows.length ? Math.round((w.reviewed / w.flows.length) * 100) : 0;
  });

  select(flow: StrideWalkFlow): void { this.pick.set(flow.id); }

  /** The first step that is not reviewed, so the stepper opens where the work is. */
  firstOpen(flow: StrideWalkFlow): number {
    const i = flow.steps.findIndex(s => !s.reviewed);
    return i < 0 ? 0 : i;
  }

  addThreat(flow: StrideWalkFlow, step: StrideWalkStep): void {
    this.nav.go('threats', { target: flow.id, add: step.category });
  }

  showThreats(flow: StrideWalkFlow): void {
    this.nav.go('threats', { target: flow.id });
  }

  async consideredNoThreat(flow: StrideWalkFlow, step: StrideWalkStep): Promise<void> {
    await this.run(() => this.store.considered({ kind: 'flow', targetId: flow.id, category: step.category }));
  }

  async notApplicable(flow: StrideWalkFlow, step: StrideWalkStep): Promise<void> {
    const reason = await this.confirmer.reason(
      'Mark as not applicable',
      `Why can ${label(step.category).toLowerCase()} not happen on "${flow.name}"? The reason is kept with the decision.`,
      'Mark as not applicable',
    );
    if (!reason) return;
    await this.run(() => this.store.notApplicable({ kind: 'flow', targetId: flow.id, category: step.category, reason }));
  }

  async takeBack(step: StrideWalkStep): Promise<void> {
    if (step.decisionId) await this.run(() => this.store.considerAgain(step.decisionId!));
  }

  private async run(op: () => Promise<unknown>): Promise<void> {
    this.error.set(null);
    try { await op(); } catch (e) { this.error.set(errorMessage(e)); }
  }
}
