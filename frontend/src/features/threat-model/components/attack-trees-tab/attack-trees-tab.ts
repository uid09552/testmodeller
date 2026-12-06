import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, effect, inject, signal, untracked } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { AttackTreeNode, AttackTrees, ThreatModelApi } from '../../../../core/api/threat-model-api';
import { EmptyStateComponent } from '../../../../shared/components/empty-state/empty-state';
import { MessageBarComponent } from '../../../../shared/components/message-bar/message-bar';
import { errorMessage, ThreatModelStore } from '../../state/threat-model.store';
import { WorkspaceNav } from '../../state/workspace-nav';
import { label } from '../../state/threat-model-view';

/**
 * Attack trees (ADR 0061): each goal with the steps that reach it. Read only; the roll-up of the likelihood is shown
 * for orientation and never changes a rating.
 */
@Component({
  selector: 'tm-attack-trees-tab',
  imports: [NgTemplateOutlet, MatIconModule, EmptyStateComponent, MessageBarComponent],
  templateUrl: './attack-trees-tab.html',
  styleUrls: ['../tm-shared.scss', './attack-trees-tab.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AttackTreesTabComponent {
  readonly store = inject(ThreatModelStore);
  private readonly api = inject(ThreatModelApi);
  private readonly nav = inject(WorkspaceNav);
  readonly label = label;

  readonly data = signal<AttackTrees | null>(null);
  readonly error = signal<string | null>(null);

  private readonly load = effect(() => {
    const id = this.store.model()?.id;
    this.store.threats();
    if (!id) return;
    untracked(() => void this.api.attackTrees(id)
      .then(d => { this.data.set(d); this.error.set(null); })
      .catch(e => this.error.set(errorMessage(e))));
  });

  open(n: AttackTreeNode): void {
    this.nav.go('threats', { select: n.id });
  }

  /** What the steps below a goal imply, in words. */
  rollup(n: AttackTreeNode): string {
    if (n.rolledUpLikelihood == null) return '';
    const how = n.operator === 'and' ? 'All steps are needed' : 'Any one step is enough';
    return `${how}: the steps imply likelihood ${n.rolledUpLikelihood} of 5${n.partial ? '. Some steps are not rated' : ''}`;
  }
}
