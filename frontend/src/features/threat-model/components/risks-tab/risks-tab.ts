import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { fv } from '../../../../core/ui/form-events';
import { MessageBarComponent } from '../../../../shared/components/message-bar/message-bar';
import { RiskThreshold, RiskTreatment, Threat, ThreatInput } from '../../../../core/api/threat-model-api';
import { EditorState, orNull } from '../../state/editor-state';
import { threatInput } from '../../state/inputs';
import { errorMessage, ThreatModelStore } from '../../state/threat-model.store';
import {
  download, FLAG_TEXT, IMPACT, isRiskFlag, label, levelText, LIKELIHOOD, riskRegisterCsv,
} from '../../state/threat-model-view';
import { EditorDrawerComponent } from '../editor-drawer/editor-drawer';
import { Column, EntityTableComponent } from '../entity-table/entity-table';
import { InvalidFieldDirective } from '../../../../shared/components/invalid-field';
import { Cell, RiskMatrixComponent } from '../risk-matrix/risk-matrix';
import { QuickEdits } from '../../state/quick-edits';
import { MenuAction } from '../../../../shared/components/context-menu/context-menu';

type Basis = 'inherent' | 'current' | 'residual';
interface RiskDraft {
  base: ThreatInput;
  il: number | null; ii: number | null; cl: number | null; ci: number | null;
  rl: number | null; ri: number | null;
  treatment: RiskTreatment;
  riskOwner: string; dueDate: string; acceptanceRationale: string; acceptedBy: string;
  acceptanceExpires: string;
}

const BASIS_TEXT: Record<Basis, string> = {
  inherent: 'Inherent', current: 'Current', residual: 'Residual',
};

/** Likelihood × impact ratings, treatment, matrix and register (FR-070, FR-071). */
@Component({
  selector: 'tm-risks-tab',
  imports: [
    MatButtonModule, MatButtonToggleModule, MatFormFieldModule, MatInputModule, MatSelectModule, MessageBarComponent,
    InvalidFieldDirective,
    EntityTableComponent, EditorDrawerComponent, RiskMatrixComponent,
  ],
  templateUrl: './risks-tab.html',
  styleUrls: ['../tm-shared.scss', './risks-tab.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RisksTabComponent {
  readonly v = fv;
  readonly store = inject(ThreatModelStore);
  private readonly quick = new QuickEdits();
  /** Quick edits of a row (right click). Accepting needs a rationale and an expiry, so it opens the editor. */
  readonly actions = (t: Threat): MenuAction[] => {
    const treatment = this.quick.choice('Treatment', 'alt_route',
      ['undecided', 'mitigate', 'avoid', 'transfer', 'accept'] as const, t.treatment,
      v => this.store.save('threats', { ...threatInput(t), treatment: v }, t));
    treatment.children = treatment.children!.map(x => x.label === 'Accept' && t.treatment !== 'accept'
      ? { ...x, label: 'Accept…', run: () => { this.edit(t); this.editor.editing()!.draft.treatment = 'accept'; } }
      : x);
    return [
      treatment,
      this.quick.choice('Priority', 'low_priority', ['high', 'medium', 'low', null] as const, t.priority ?? null,
        v => this.store.save('threats', { ...threatInput(t), priority: v }, t)),
      this.quick.copyId(t.displayId),
    ];
  };

  readonly basis = signal<Basis>('current');
  readonly cell = signal<{ likelihood: number; impact: number } | null>(null);
  readonly scale = [1, 2, 3, 4, 5];
  readonly likelihoodNames = LIKELIHOOD;
  readonly impactNames = IMPACT;
  readonly treatments: RiskTreatment[] = ['undecided', 'mitigate', 'avoid', 'transfer', 'accept'];
  readonly label = label;
  readonly bases: Basis[] = ['current', 'inherent', 'residual'];
  readonly basisText = BASIS_TEXT;
  readonly flagText = FLAG_TEXT;
  readonly isRiskFlag = isRiskFlag;
  readonly minExpiry = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);

  /** Open and accepted threats: the ones a risk register is about. */
  private readonly live = computed(() =>
    this.store.threats().filter(t => t.status === 'open' || t.status === 'accepted'));

  readonly cells = computed<Cell[]>(() => {
    const m = new Map<string, number>();
    for (const t of this.live()) {
      const r = this.ratingOf(t);
      if (r) m.set(`${r.likelihood}:${r.impact}`, (m.get(`${r.likelihood}:${r.impact}`) ?? 0) + 1);
    }
    return [...m].map(([k, count]) => {
      const [likelihood, impact] = k.split(':').map(Number);
      return { likelihood, impact, count };
    });
  });

  readonly rows = computed(() => {
    const c = this.cell();
    return this.live().filter(t => {
      if (!c) return true;
      const r = this.ratingOf(t);
      return !!r && r.likelihood === c.likelihood && r.impact === c.impact;
    });
  });

  readonly columns = computed<Column<Threat>[]>(() => [
    { key: 'title', label: 'Threat', text: t => `${t.displayId} ${t.title}`, minWidth: 'var(--tm-size-160)' },
    { key: 'inherent', label: 'Inherent', text: t => (t.inherentScore ? `${t.inherentScore} ${levelText(t.inherentLevel)}` : 'Not assessed'), sort: t => t.inherentScore ?? -1 },
    { key: 'current', label: 'Current', text: t => (t.currentScore ? `${t.currentScore} ${levelText(t.currentLevel)}` : 'Not assessed'), sort: t => t.currentScore ?? -1 },
    { key: 'residual', label: 'Residual', text: t => (t.residualScore ? `${t.residualScore} ${levelText(t.residualLevel)}` : 'Not assessed'), sort: t => t.residualScore ?? -1 },
    { key: 'treatment', label: 'Treatment', text: t => label(t.treatment) },
    { key: 'owner', label: 'Owner', text: t => t.riskOwner ?? '—' },
    { key: 'flags', label: 'Flags', text: t => t.flags.filter(isRiskFlag).map(f => FLAG_TEXT[f]).join('; ') },
    { key: 'due', label: 'Due', text: t => (t.dueDate ?? '—') + (t.flags.includes('overdue') ? ' ⚠ Overdue' : ''), sort: t => t.dueDate ?? '9999' },
  ]);

  readonly editor = new EditorState<Threat, RiskDraft>(
    (d, item) => {
      const rating = (l: number | null, i: number | null) => (l && i ? { likelihood: l, impact: i } : null);
      return this.store.save('threats', {
        ...d.base,
        inherent: rating(d.il, d.ii), current: rating(d.cl, d.ci), residual: rating(d.rl, d.ri),
        treatment: d.treatment,
        riskOwner: orNull(d.riskOwner), dueDate: orNull(d.dueDate),
        acceptanceRationale: orNull(d.acceptanceRationale), acceptedBy: orNull(d.acceptedBy),
        acceptanceExpires: d.treatment === 'accept' ? orNull(d.acceptanceExpires) : null,
      }, item ?? undefined);
    },
    t => this.store.remove('threats', t.id),
  );

  // Thresholds editor.
  readonly editingThresholds = signal<RiskThreshold[] | null>(null);
  readonly thresholdError = signal<string | null>(null);

  private ratingOf(t: Threat) {
    const b = this.basis();
    return b === 'inherent' ? t.inherent : b === 'residual' ? t.residual : t.current;
  }

  setBasis(b: Basis): void {
    this.basis.set(b);
    this.cell.set(null);
  }

  pick(c: { likelihood: number; impact: number }): void {
    const s = this.cell();
    this.cell.set(s && s.likelihood === c.likelihood && s.impact === c.impact ? null : c);
  }

  edit(t: Threat): void {
    this.editor.open(t, {
      base: threatInput(t),
      il: t.inherent?.likelihood ?? null, ii: t.inherent?.impact ?? null,
      cl: t.current?.likelihood ?? null, ci: t.current?.impact ?? null,
      rl: t.residual?.likelihood ?? null, ri: t.residual?.impact ?? null,
      acceptanceExpires: t.acceptanceExpires ?? '',
      treatment: t.treatment, riskOwner: t.riskOwner ?? '', dueDate: t.dueDate ?? '',
      acceptanceRationale: t.acceptanceRationale ?? '', acceptedBy: t.acceptedBy ?? '',
    });
  }

  exportCsv(): void {
    download('risk-register.csv', riskRegisterCsv(this.rows()), 'text/csv');
  }

  editThresholds(): void {
    this.thresholdError.set(null);
    this.editingThresholds.set(this.store.model()!.thresholds.map(t => ({ ...t })));
  }

  async saveThresholds(): Promise<void> {
    const m = this.store.model()!;
    try {
      await this.store.saveModel({
        name: m.name, scope: m.scope, objectives: m.objectives, assumptions: m.assumptions,
        exclusions: m.exclusions, thresholds: this.editingThresholds()!,
      });
      this.editingThresholds.set(null);
    } catch (e) {
      this.thresholdError.set(errorMessage(e));
    }
  }
}
