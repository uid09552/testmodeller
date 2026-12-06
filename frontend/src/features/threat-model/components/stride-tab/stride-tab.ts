import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { ConfirmService } from '../../../../core/ui/confirm';
import { EmptyStateComponent } from '../../../../shared/components/empty-state/empty-state';
import { MessageBarComponent } from '../../../../shared/components/message-bar/message-bar';
import { StrideCell, StrideRow } from '../../../../core/api/threat-model-api';
import { errorMessage, ThreatModelStore } from '../../state/threat-model.store';
import { csv, download, label } from '../../state/threat-model-view';
import { WorkspaceNav } from '../../state/workspace-nav';

const STATE_TEXT: Record<StrideCell['state'], string> = {
  'not-considered': 'Not considered', candidate: 'Candidate', open: 'Open', mitigated: 'Mitigated',
  'not-applicable': 'Not applicable', considered: 'Considered',
};
const STATE_ICON: Record<StrideCell['state'], string> = {
  'not-considered': 'radio_button_unchecked', candidate: 'help', open: 'bolt', mitigated: 'verified_user',
  'not-applicable': 'block', considered: 'task_alt',
};
const CLASS_TEXT: Record<StrideRow['elementClass'], string> = {
  'external-entity': 'External entity', process: 'Process', 'data-store': 'Data store', 'data-flow': 'Data flow',
};

/**
 * STRIDE per element (ADR 0049): every component and data flow against the categories that apply to its kind.
 * A cell is considered when a threat of the category targets the element or someone decided it does not apply.
 */
@Component({
  selector: 'tm-stride-tab',
  imports: [
    MatButtonModule, MatIconModule, MatMenuModule, MatProgressBarModule, MatTooltipModule, EmptyStateComponent,
    MessageBarComponent,
  ],
  templateUrl: './stride-tab.html',
  styleUrls: ['../tm-shared.scss', './stride-tab.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StrideTabComponent {
  readonly store = inject(ThreatModelStore);
  readonly nav = inject(WorkspaceNav);
  private readonly confirmer = inject(ConfirmService);

  readonly label = label;
  readonly stateText = STATE_TEXT;
  readonly stateIcon = STATE_ICON;
  readonly classText = CLASS_TEXT;
  readonly error = signal<string | null>(null);

  readonly matrix = this.store.strideMatrix;
  readonly columns = computed(() => this.matrix()?.rows[0]?.cells.map(c => c.category) ?? []);
  readonly percent = computed(() => {
    const m = this.matrix();
    return m && m.applicable > 0 ? Math.round((m.considered / m.applicable) * 100) : 0;
  });

  showThreats(row: StrideRow): void {
    this.nav.go('threats', { target: row.id });
  }

  addThreat(row: StrideRow, cell: StrideCell): void {
    this.nav.go('threats', { target: row.id, add: cell.category });
  }

  async notApplicable(row: StrideRow, cell: StrideCell): Promise<void> {
    const reason = await this.confirmer.reason(
      'Mark as not applicable',
      `Why can ${label(cell.category).toLowerCase()} not happen to "${row.name}"? The reason is kept with the decision.`,
      'Mark as not applicable',
    );
    if (!reason) return;
    await this.run(() => this.store.notApplicable({ kind: row.kind, targetId: row.id, category: cell.category, reason }));
  }

  async consideredNoThreat(row: StrideRow, cell: StrideCell): Promise<void> {
    await this.run(() => this.store.considered({ kind: row.kind, targetId: row.id, category: cell.category }));
  }

  async considerAgain(cell: StrideCell): Promise<void> {
    if (cell.decisionId) await this.run(() => this.store.considerAgain(cell.decisionId!));
  }

  exportCsv(): void {
    const m = this.matrix();
    if (!m) return;
    const cols = this.columns();
    download('stride-matrix.csv', csv([
      ['element', 'kind', ...cols],
      ...m.rows.map(r => [r.name, CLASS_TEXT[r.elementClass], ...r.cells.map(c => c.applicable ? STATE_TEXT[c.state] : 'n/a')]),
    ]), 'text/csv');
  }

  private async run(op: () => Promise<unknown>): Promise<void> {
    this.error.set(null);
    try { await op(); } catch (e) { this.error.set(errorMessage(e)); }
  }
}
