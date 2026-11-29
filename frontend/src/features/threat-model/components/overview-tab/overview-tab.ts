import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { fv } from '../../../../core/ui/form-events';
import { EmptyStateComponent } from '../../../../shared/components/empty-state/empty-state';
import { KpiComponent } from '../../../../shared/components/kpi/kpi';
import { MessageBarComponent } from '../../../../shared/components/message-bar/message-bar';
import { InvalidFieldDirective } from '../../../../shared/components/invalid-field';
import { CompletenessFinding, ThreatModelInput } from '../../../../core/api/threat-model-api';
import { errorMessage, ThreatModelStore } from '../../state/threat-model.store';
import { label, LEVEL_ORDER, levelText } from '../../state/threat-model-view';
import { WorkspaceNav } from '../../state/workspace-nav';
import { RiskMatrixComponent } from '../risk-matrix/risk-matrix';

/** Scope of the threat model and a summary of what is in it (FR-076). */
@Component({
  selector: 'tm-overview-tab',
  imports: [
    MatButtonModule, MatCardModule, MatFormFieldModule, MatInputModule, MatProgressSpinnerModule, EmptyStateComponent,
    KpiComponent, MessageBarComponent, InvalidFieldDirective, RiskMatrixComponent,
  ],
  templateUrl: './overview-tab.html',
  styleUrls: ['../tm-shared.scss', './overview-tab.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class OverviewTabComponent {
  readonly v = fv;
  readonly store = inject(ThreatModelStore);
  readonly nav = inject(WorkspaceNav);
  readonly levels = LEVEL_ORDER;
  readonly levelText = levelText;
  readonly label = label;

  readonly draft = signal<ThreatModelInput>({ name: '' });
  readonly attempted = signal(false);
  readonly saving = signal(false);
  readonly saved = signal(false);
  readonly error = signal<string | null>(null);

  readonly s = computed(() => this.store.summary());
  readonly verified = computed(() => {
    const r = this.s()?.controlsVerifiedRatio;
    return r == null ? '—' : `${Math.round(r * 100)}%`;
  });
  readonly openThreats = computed(() => this.s()?.threatsByStatus['open'] ?? 0);

  constructor() {
    effect(() => {
      const m = this.store.model();
      if (!m) return;
      untracked(() => this.draft.set({
        name: m.name, scope: m.scope ?? '', objectives: m.objectives ?? '',
        assumptions: m.assumptions ?? '', exclusions: m.exclusions ?? '',
      }));
    });
  }

  /** Opens the entity a finding is about, in the tab that edits it. */
  openFinding(f: CompletenessFinding): void {
    const tab = f.entityKind === 'component' ? 'components' : f.entityKind === 'flow' ? 'data-flows'
      : f.entityKind === 'control' ? 'controls' : 'threats';
    this.nav.go(tab, { select: f.entityId });
  }

  async save(): Promise<void> {
    const m = this.store.model();
    if (!m) return;
    this.attempted.set(true);
    if (!this.draft().name.trim()) return;
    this.saving.set(true);
    this.error.set(null);
    this.saved.set(false);
    try {
      await this.store.saveModel({ ...this.draft(), thresholds: m.thresholds });
      this.saved.set(true);
    } catch (e) {
      this.error.set(errorMessage(e));
    } finally {
      this.saving.set(false);
    }
  }
}
