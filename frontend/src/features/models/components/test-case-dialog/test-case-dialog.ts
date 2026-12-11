import {
  afterNextRender, ChangeDetectionStrategy, Component, computed, DestroyRef, effect, inject, input,
  output, signal, TemplateRef, untracked, viewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatRadioModule } from '@angular/material/radio';
import { MatSelectModule } from '@angular/material/select';
import { fv } from '../../../../core/ui/form-events';
import { formatDataTable, parseDataTable } from '../../state/data-table-text';
import { InvalidFieldDirective } from '../../../../shared/components/invalid-field';
import {
  EDITOR_PROJECT_ID, ProjectThreats, ThreatOption,
} from '../../../threat-model/state/project-threats';
import {
  StateTest, TestCategory, TestPolarity,
  TEST_CATEGORIES, TEST_POLARITIES, testToGherkin, safeExternalUrl,
} from '../../state/model-editor.store';

/** The editable fields of a test case (id and seq are not user-editable). */
export type TestDraft = Omit<StateTest, 'id' | 'seq'>;

/**
 * Dialog (`MatDialog`) for a single Gherkin test case attached to a state. It opens when it is
 * rendered and closes when it is removed; it stays open until Save or Cancel: Escape and a click
 * on the backdrop do not discard the draft.
 */
@Component({
  selector: 'tm-test-case-dialog',
  imports: [
    MatButtonModule, MatDialogModule, MatFormFieldModule, MatIconModule, MatInputModule, MatRadioModule,
    MatSelectModule, InvalidFieldDirective,
  ],
  templateUrl: './test-case-dialog.html',
  styleUrl: './test-case-dialog.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TestCaseDialogComponent {
  /** The test being edited; the dialog works on a local draft until saved. */
  readonly test      = input.required<StateTest>();
  readonly stateName = input<string>('');
  /** Displayed id, e.g. "LoginFlow_3". */
  readonly ref = input<string>('');

  /**
   * Project whose threats the test case may cover (ADR 0016). Falls back to
   * the model editor's project; without one, the Threats field is hidden.
   */
  readonly projectId = input<string | null>(null);

  readonly save   = output<TestDraft>();
  readonly cancelled = output<void>();

  private readonly editorProject = inject(EDITOR_PROJECT_ID, { optional: true });
  private readonly projectThreats = inject(ProjectThreats);
  /** Threats of the project; empty until loaded, or when it has no threat model. */
  readonly threatOptions = signal<ThreatOption[]>([]);
  readonly threatsError = signal<string | null>(null);

  private readonly dialogs = inject(MatDialog);
  private readonly content = viewChild.required<TemplateRef<unknown>>('content');
  private dialogRef: MatDialogRef<unknown> | null = null;


  /** Fields show their error after the first blur or a Save attempt, not while typing. */
  readonly nameTouched = signal(false);
  readonly implementationTouched = signal(false);
  readonly backlogTouched = signal(false);

  constructor() {
    // Nothing closes the dialog except Save and Cancel (disableClose), and removing the component.
    afterNextRender(() => {
      this.dialogRef = this.dialogs.open(this.content(), {
        width: 'var(--tm-size-180)', disableClose: true, autoFocus: 'first-tabbable',
      });
    });
    inject(DestroyRef).onDestroy(() => this.dialogRef?.close());
    effect(() => {
      const project = this.projectId() ?? this.editorProject?.() ?? null;
      untracked(() => void this.loadThreats(project));
    });
  }

  private async loadThreats(project: string | null): Promise<void> {
    if (!project) {
      this.threatOptions.set([]);
      return;
    }
    try {
      this.threatOptions.set(await this.projectThreats.options(project));
      this.threatsError.set(null);
    } catch {
      this.threatsError.set('The threats of this project could not be loaded.');
    }
  }

  readonly categories = TEST_CATEGORIES;
  readonly polarities = TEST_POLARITIES;

  // ── Local draft ────────────────────────────────────────────────────────────
  private readonly draft = signal<TestDraft | null>(null);

  private current(): TestDraft {
    const d = this.draft();
    if (d) return d;
    const t = this.test();
    return {
      name: t.name, category: t.category, polarity: t.polarity,
      given: t.given, when: t.when, then: t.then,
      implementationUrl: t.implementationUrl ?? '',
      backlogUrl: t.backlogUrl ?? '',
      ...(t.threatIds ? { threatIds: t.threatIds } : {}),
      ...(t.dataTable ? { dataTable: t.dataTable } : {}),
    };
  }

  readonly name     = computed(() => this.current().name);
  readonly category = computed(() => this.current().category);
  readonly polarity = computed(() => this.current().polarity);
  readonly given    = computed(() => this.current().given);
  readonly when     = computed(() => this.current().when);
  readonly then     = computed(() => this.current().then);
  readonly implementationUrl = computed(() => this.current().implementationUrl ?? '');
  readonly backlogUrl        = computed(() => this.current().backlogUrl ?? '');
  readonly threatIds         = computed(() => this.current().threatIds ?? []);

  /** Null when the field is non-empty but not a usable http(s) link. */
  readonly implementationHref = computed(() => safeExternalUrl(this.implementationUrl()));
  readonly backlogHref        = computed(() => safeExternalUrl(this.backlogUrl()));

  readonly implementationInvalid = computed(() =>
    this.implementationUrl().trim().length > 0 && !this.implementationHref());
  readonly backlogInvalid = computed(() =>
    this.backlogUrl().trim().length > 0 && !this.backlogHref());

  readonly nameInvalid = computed(() => this.nameTouched() && this.name().trim().length === 0);
  readonly implementationShown = computed(() => this.implementationTouched() && this.implementationInvalid());
  readonly backlogShown = computed(() => this.backlogTouched() && this.backlogInvalid());

  readonly fv = fv;

  private patch(changes: Partial<TestDraft>): void {
    this.draft.set({ ...this.current(), ...changes });
  }

  setName(v: string):            void { this.patch({ name: v }); }
  setCategory(v: string):        void { this.patch({ category: v as TestCategory }); }
  setPolarity(v: string):        void { this.patch({ polarity: v as TestPolarity }); }
  setGiven(v: string):           void { this.patch({ given: v }); }
  setWhen(v: string):            void { this.patch({ when: v }); }
  setThen(v: string):            void { this.patch({ then: v }); }
  setImplementationUrl(v: string): void { this.patch({ implementationUrl: v }); }
  setBacklogUrl(v: string):        void { this.patch({ backlogUrl: v }); }

  // Data table: edited as text (`| a | b |` per line), parsed when typing.
  readonly dataText = signal<string | null>(null);
  readonly dataTextValue = computed(() => this.dataText() ?? formatDataTable(this.current().dataTable));
  private readonly parsedData = computed(() => parseDataTable(this.dataTextValue()));
  readonly dataError = computed(() => {
    const p = this.parsedData();
    return typeof p === 'string' ? p : '';
  });
  readonly dataHint = computed(() => {
    const p = this.parsedData();
    return p && typeof p !== 'string'
      ? `${p.rows.length} ${p.rows.length === 1 ? 'row' : 'rows'}, ${p.columns.length} ${p.columns.length === 1 ? 'column' : 'columns'}`
      : '';
  });
  setDataText(v: string): void {
    this.dataText.set(v);
    const p = parseDataTable(v);
    if (typeof p === 'string') return;
    const { dataTable: _old, ...rest } = this.current();
    this.draft.set(p ? { ...rest, dataTable: p } : rest);
  }
  /** From the multiple `mat-select`: a change event or the chosen ids. */
  setThreats(e: unknown): void {
    const v = (e && typeof e === 'object' && 'value' in e ? (e as { value: unknown }).value : e) as string | string[];
    this.patch({ threatIds: Array.isArray(v) ? v : v ? [v] : [] });
  }

  /** Live Gherkin preview of the draft. */
  readonly preview = computed(() =>
    testToGherkin({ id: 'preview', seq: this.test().seq, ...this.current() }, this.ref()),
  );

  readonly valid = computed(() =>
    this.current().name.trim().length > 0
    && !this.implementationInvalid()
    && !this.backlogInvalid()
    && !this.dataError());

  onSave(): void {
    if (!this.valid()) {
      this.nameTouched.set(true);
      this.implementationTouched.set(true);
      this.backlogTouched.set(true);
      return;
    }
    this.save.emit(this.current());
  }

  categoryLabel(c: TestCategory): string {
    return { unit: 'Unit', integration: 'Integration', feature: 'Feature' }[c];
  }
}
