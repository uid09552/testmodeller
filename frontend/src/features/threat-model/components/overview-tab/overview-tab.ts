import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { EmptyStateComponent } from '../../../../shared/components/empty-state/empty-state';
import { KpiComponent } from '../../../../shared/components/kpi/kpi';
import { CompletenessFinding } from '../../../../core/api/threat-model-api';
import { ThreatModelStore } from '../../state/threat-model.store';
import { label, LEVEL_ORDER, levelText } from '../../state/threat-model-view';
import { WorkspaceNav } from '../../state/workspace-nav';
import { RiskMatrixComponent } from '../risk-matrix/risk-matrix';

/** A summary of what is in the threat model (FR-076). Its description (scope and so on) is the Description tab. */
@Component({
  selector: 'tm-overview-tab',
  imports: [
    MatButtonModule, MatCardModule, EmptyStateComponent, KpiComponent, RiskMatrixComponent,
  ],
  templateUrl: './overview-tab.html',
  styleUrls: ['../tm-shared.scss', './overview-tab.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class OverviewTabComponent {
  readonly store = inject(ThreatModelStore);
  readonly nav = inject(WorkspaceNav);
  /** A STRIDE review shows no risk ratings (ADR 0049). */
  readonly stride = computed(() => this.store.model()?.method === 'stride');
  readonly levels = LEVEL_ORDER;
  readonly levelText = levelText;
  readonly label = label;

  readonly s = computed(() => this.store.summary());
  readonly verified = computed(() => {
    const r = this.s()?.controlsVerifiedRatio;
    return r == null ? '—' : `${Math.round(r * 100)}%`;
  });
  readonly openThreats = computed(() => this.s()?.threatsByStatus['open'] ?? 0);

  /** Opens the entity a finding is about, in the tab that edits it. */
  openFinding(f: CompletenessFinding): void {
    const tab = f.entityKind === 'component' ? 'components' : f.entityKind === 'flow' ? 'data-flows'
      : f.entityKind === 'control' ? 'controls' : 'threats';
    this.nav.go(tab, { select: f.entityId });
  }
}
