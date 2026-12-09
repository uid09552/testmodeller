import {
  ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked, viewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDialog } from '@angular/material/dialog';
import { MatExpansionModule } from '@angular/material/expansion';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { fv } from '../../../../core/ui/form-events';
import { StatusPillComponent } from '../../../../shared/components/status-pill/status-pill';
import { InvalidFieldDirective } from '../../../../shared/components/invalid-field';
import { RecordResultDialogComponent, RecordResultDialogData } from '../record-result-dialog/record-result-dialog';
import {
  SecurityTest, SecurityTestInput, SecurityTestOutcome, SecurityTestStatus, SecurityTestType,
} from '../../../../core/api/threat-model-api';
import { EditorState, orNull } from '../../state/editor-state';
import { testInput } from '../../state/inputs';
import { errorMessage, ThreatModelStore } from '../../state/threat-model.store';
import {
  download, label, securityTestsCsv, securityTestsGherkin, aiMark } from '../../state/threat-model-view';
import { AiBadgeComponent } from '../ai-badge/ai-badge';
import { EditorDrawerComponent } from '../editor-drawer/editor-drawer';
import { Column, EntityTableComponent } from '../entity-table/entity-table';
import { MultiPickComponent } from '../multi-pick/multi-pick';
import { ConvertTestComponent } from '../convert-test/convert-test';
import { QuickEdits } from '../../state/quick-edits';
import { MenuAction } from '../../../../shared/components/context-menu/context-menu';

/** Latest result as a symbol and a word. */
export function resultText(t: SecurityTest): string {
  switch (t.lastResult?.outcome) {
    case 'passed': return '✓ Passed';
    case 'failed': return '✗ Failed';
    case 'not-run': return '– Not run';
    default: return '—';
  }
}

type TestDraft = SecurityTestInput & { preconditionsText: string };

/** Security tests of the threat model, separate from feature test cases (FR-073..FR-075). */
@Component({
  selector: 'tm-security-tests-tab',
  imports: [
    AiBadgeComponent, MatButtonModule, MatCheckboxModule, MatExpansionModule, MatFormFieldModule, MatIconModule,
    MatInputModule, MatSelectModule, StatusPillComponent, InvalidFieldDirective, EntityTableComponent, EditorDrawerComponent, MultiPickComponent,
    ConvertTestComponent,
  ],
  templateUrl: './security-tests-tab.html',
  styleUrls: ['../tm-shared.scss', './security-tests-tab.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SecurityTestsTabComponent {
  readonly v = fv;
  readonly store = inject(ThreatModelStore);
  private readonly quick = new QuickEdits();
  /** Quick edits of a row (right click). */
  readonly actions = (t: SecurityTest): MenuAction[] => [
    this.quick.choice('Status', 'flag', ['draft', 'ready', 'obsolete'] as const, t.status,
      v => this.store.bulkTestStatus([t.id], v)),
    { label: 'Record result', icon: 'fact_check', run: () => this.startRecording(t) },
    this.quick.duplicateAs('security-tests', { ...testInput(t), title: `${t.title} (copy)`, status: 'draft' }, `a copy of ${t.displayId}`),
    this.quick.copyId(t.displayId),
    this.quick.remove('security-tests', t.id, t.displayId, `Delete security test ${t.displayId} and its results?`),
  ];

  /** Quick edits of the ticked rows: one status for all of them, one message with the count. */
  readonly selectionActions = (ids: string[]): MenuAction[] => [
    {
      label: 'Status', icon: 'flag',
      children: (['draft', 'ready', 'obsolete'] as const).map(v => ({
        label: label(v),
        run: () => this.quick.run(`${ids.length} tests set to ${label(v)}.`, () => this.store.bulkTestStatus(ids, v)),
      })),
    },
  ];

  private readonly dialog = inject(MatDialog);
  readonly selectId = input<string | null>(null);
  readonly types: SecurityTestType[] = [
    'negative-authorization', 'authentication', 'input-validation', 'transport-security',
    'configuration-review', 'resilience', 'logging-audit', 'other',
  ];
  readonly statuses: SecurityTestStatus[] = ['draft', 'ready', 'obsolete'];

  /** The test is now obsolete with a new version: close the editor and reload. */
  async onConverted(): Promise<void> {
    this.editor.close();
    await this.store.refresh();
  }
  readonly outcomes: SecurityTestOutcome[] = ['passed', 'failed', 'not-run'];
  readonly label = label;
  readonly resultText = resultText;

  readonly status = signal('');
  readonly type = signal('');
  readonly result = signal('');
  readonly checked = signal<string[]>([]);
  readonly message = signal<string | null>(null);
  private readonly table = viewChild<EntityTableComponent<SecurityTest>>(EntityTableComponent);


  readonly threatOptions = computed(() =>
    this.store.threats().filter(t => t.status !== 'dismissed' && t.status !== 'candidate')
      .map(t => ({ id: t.id, label: `${t.displayId} ${t.title}` })));
  readonly controlOptions = computed(() =>
    this.store.controls().map(c => ({ id: c.id, label: `${c.displayId} ${c.name}` })));

  readonly rows = computed(() => this.store.tests().filter(t =>
    (!this.status() || t.status === this.status())
    && (!this.type() || t.type === this.type())
    && (!this.result() || (t.lastResult?.outcome ?? 'none') === this.result())));

  private ids(ids: string[], items: { id: string; displayId: string }[]): string {
    return ids.map(id => items.find(x => x.id === id)?.displayId ?? '?').join(', ') || '—';
  }

  readonly columns = computed<Column<SecurityTest>[]>(() => [
    { key: 'title', label: 'Test', text: t => `${t.displayId} ${t.title}${aiMark(t)}${t.stale ? ` ⚠ Stale: ${t.stale}` : ''}`,
      sort: t => Number(t.displayId.slice(4)) },
    { key: 'type', label: 'Type', text: t => label(t.type) },
    { key: 'threats', label: 'Threats', text: t => this.ids(t.threatIds, this.store.threats()) },
    { key: 'controls', label: 'Controls', text: t => this.ids(t.controlIds, this.store.controls()) },
    { key: 'status', label: 'Status', text: t => label(t.status) + (t.origin === 'generated' ? ' (generated)' : '') },
    { key: 'result', label: 'Latest result', text: t => resultText(t) },
  ]);

  readonly editor = new EditorState<SecurityTest, TestDraft>(
    (d, item) => {
      const { preconditionsText, ...input } = d;
      return this.store.save('security-tests', {
        ...input,
        objective: orNull(input.objective),
        preconditions: preconditionsText.split('\n').map(s => s.trim()).filter(Boolean),
        steps: input.steps.filter(s => s.action.trim()),
      }, item ?? undefined);
    },
    t => this.store.remove('security-tests', t.id),
  );

  constructor() {
    effect(() => {
      const t = this.store.tests().find(x => x.id === this.selectId());
      if (t) untracked(() => this.edit(t));
    });
  }

  add(): void {
    this.editor.open(null, {
      title: '', objective: '', preconditions: [], preconditionsText: '',
      steps: [{ action: '', expected: '' }], type: 'negative-authorization', status: 'draft',
      threatIds: [], controlIds: [],
    });
  }

  edit(t: SecurityTest): void {
    this.editor.open(t, { ...testInput(t), preconditionsText: t.preconditions.join('\n') });
  }

  addStep(d: TestDraft): void {
    d.steps = [...d.steps, { action: '', expected: '' }];
  }

  removeStep(d: TestDraft, i: number): void {
    d.steps = d.steps.filter((_, j) => j !== i);
  }

  async generate(): Promise<void> {
    this.message.set(null);
    const selected = this.store.threats().filter(t => this.selectedThreats().includes(t.id)).map(t => t.id);
    try {
      const r = await this.store.generateTests(selected.length ? selected : undefined);
      this.message.set(`${r.created.length} draft test(s) generated` + (r.skipped ? `, ${r.skipped} skipped (already exist)` : '') + '. Review them and mark them ready.');
      if (r.created.length) this.status.set('draft');
    } catch (e) {
      this.message.set(errorMessage(e));
    }
  }

  /** Threats chosen for generation; empty means all open and accepted ones. */
  readonly selectedThreats = signal<string[]>([]);

  toggleThreat(id: string): void {
    this.selectedThreats.update(s => (s.includes(id) ? s.filter(x => x !== id) : [...s, id]));
  }

  async markReady(): Promise<void> {
    const ids = this.checked();
    if (!ids.length) return;
    try {
      await this.store.bulkTestStatus(ids, 'ready');
      this.table()?.clearChecked();
      this.message.set(`${ids.length} test(s) marked ready.`);
    } catch (e) {
      this.message.set(errorMessage(e));
    }
  }

  /** Opens the "Record result" dialog; a stored result closes the drawer too. */
  startRecording(t: SecurityTest): void {
    const ref = this.dialog.open<RecordResultDialogComponent, RecordResultDialogData, boolean>(RecordResultDialogComponent, {
      width: '26rem', maxWidth: '95vw',
      data: {
        heading: `${t.displayId} ${t.title}`,
        save: (outcome, note) => this.store.recordResult(t.id, outcome, note),
      },
    });
    ref.afterClosed().subscribe(stored => {
      if (stored) this.editor.close();
    });
  }

  /** The tests the table currently shows (filters and text filter applied). */
  private shown(): SecurityTest[] {
    return this.table()?.visible() ?? this.rows();
  }

  exportCsv(): void {
    download('security-tests.csv', securityTestsCsv(this.shown(), this.store.threats()), 'text/csv');
  }

  exportGherkin(): void {
    const name = this.store.model()?.name ?? 'Security tests';
    download('security-tests.feature', securityTestsGherkin(this.shown(), this.store.threats(), name), 'text/plain');
  }
}
