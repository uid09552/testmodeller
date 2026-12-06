import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatSelectModule } from '@angular/material/select';
import { ChangeLog, GateResult, ManagementView, ReleaseSummary, RiskLevel, SecurityDebtItem, ThreatModelApi } from '../../../../core/api/threat-model-api';
import { KpiComponent } from '../../../../shared/components/kpi/kpi';
import { MessageBarComponent } from '../../../../shared/components/message-bar/message-bar';
import { errorMessage, ThreatModelStore } from '../../state/threat-model.store';
import { adminCrossings, cleartextCrossings } from '../../state/protocols';
import { label } from '../../state/threat-model-view';

const LEVELS: RiskLevel[] = ['critical', 'high', 'moderate', 'low'];

/**
 * The management view (ADR 0060): open threats by level, the pipeline gate, the highest risks, the trend between
 * baselines and the security debt. Read only: nothing here changes a rating or a status.
 */
@Component({
  selector: 'tm-management-tab',
  imports: [MatFormFieldModule, MatIconModule, MatSelectModule, KpiComponent, MessageBarComponent],
  templateUrl: './management-tab.html',
  styleUrls: ['../tm-shared.scss', './management-tab.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ManagementTabComponent {
  readonly store = inject(ThreatModelStore);
  private readonly api = inject(ThreatModelApi);
  readonly label = label;
  readonly levels = LEVELS;

  /** Flows that carry cleartext across a trust boundary, and administrative protocols across one (issue #119). */
  readonly cleartext = computed(() => cleartextCrossings(this.store.flows()));
  readonly admin = computed(() => adminCrossings(this.store.flows()));

  readonly view = signal<ManagementView | null>(null);
  readonly debt = signal<SecurityDebtItem[]>([]);
  readonly gate = signal<GateResult | null>(null);
  readonly release = signal<ReleaseSummary | null>(null);
  readonly log = signal<ChangeLog | null>(null);
  readonly level = signal<RiskLevel>('high');
  readonly error = signal<string | null>(null);

  /** Read again whenever the model reloads. */
  private readonly load = effect(() => {
    const id = this.store.model()?.id;
    this.store.threats();
    if (!id) return;
    untracked(() => void Promise.all([this.api.management(id), this.api.securityDebt(id), this.api.releaseSummary(id), this.api.changes(id)])
      .then(([v, d, r, l]) => { this.view.set(v); this.debt.set(d); this.release.set(r); this.log.set(l); this.error.set(null); })
      .catch(e => this.error.set(errorMessage(e))));
  });

  private readonly loadGate = effect(() => {
    const id = this.store.model()?.id;
    const level = this.level();
    this.store.threats();
    if (!id) return;
    untracked(() => void this.api.gate(id, level).then(g => this.gate.set(g)).catch(e => this.error.set(errorMessage(e))));
  });

  count(by: Record<string, number> | undefined, level: string): number {
    return by?.[level] ?? 0;
  }

  /** The columns of the trend, all levels in the order shown. */
  readonly trendLevels = [...LEVELS, 'not-assessed'];
}
