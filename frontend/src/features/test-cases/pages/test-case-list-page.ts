import {
  ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { OrgApi, StaleReason } from '../../../core/api/org-api';
import { readJson, writeJson } from '../../../core/persistence/local-store';
import { singleLine } from '../../models/state/node-fit';
import { ProjectScope } from '../../../core/layout/project-scope';
import { ExplorerStore } from '../../explorer/state/explorer.store';
import { fromRemote, PersistedModel, testToInput } from '../../models/state/model-mapping';
import {
  StateTest, TestCategory, gherkinClause, testRefPrefix, safeExternalUrl, resultLabel,
} from '../../models/state/model-editor.store';
import {
  TestCaseDialogComponent, TestDraft,
} from '../../models/components/test-case-dialog/test-case-dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatRadioModule } from '@angular/material/radio';
import { MatSelectModule } from '@angular/material/select';
import { firstValueFrom } from 'rxjs';
import { ToastService } from '../../../core/ui/toast';
import { fv } from '../../../core/ui/form-events';
import { EmptyStateComponent } from '../../../shared/components/empty-state/empty-state';
import { KpiComponent } from '../../../shared/components/kpi/kpi';
import { MessageBarComponent } from '../../../shared/components/message-bar/message-bar';
import { PageHeaderComponent } from '../../../shared/components/page-header/page-header';
import type { ImportResultsDialogData } from '../../test-results/import-results-dialog';
import {
  CATEGORY_ORDER, EMPTY_FILTERS, GroupKey, LinkFilter, SortKey, SortState, TestCaseFilters,
  TestRow, activeFilterCount, facetOptions, filterRows, groupRows, sortRows, toggleSort, toGridLines,
} from '../state/test-case-view';
import { TestCaseGridComponent } from '../components/test-case-grid/test-case-grid';

/** Table layout the user chose; remembered across visits (per browser). */
interface ViewPrefs {
  filters: TestCaseFilters;
  sort: SortState;
  groupBy: GroupKey;
}

const VIEW_KEY = 'test-cases:view';
const DEFAULT_SORT: SortState = { key: 'ref', dir: 'asc' };

@Component({
  selector: 'tm-test-case-list-page',
  imports: [
    MatButtonModule, MatButtonToggleModule, MatFormFieldModule, MatIconModule, MatInputModule,
    MatProgressSpinnerModule, MatRadioModule, MatSelectModule,
    EmptyStateComponent, KpiComponent, MessageBarComponent, PageHeaderComponent,
    TestCaseDialogComponent, TestCaseGridComponent,
  ],
  templateUrl: './test-case-list-page.html',
  styleUrl: './test-case-list-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TestCaseListPageComponent {
  private readonly dialog   = inject(MatDialog);
  private readonly toasts   = inject(ToastService);
  protected readonly fv = fv;
  private readonly explorer = inject(ExplorerStore);
  private readonly scope    = inject(ProjectScope);
  private readonly api      = inject(OrgApi);
  private readonly route    = inject(ActivatedRoute);
  private readonly router   = inject(Router);
  /** `?open=<testCaseId>`: a link from another page (e.g. Traceability) to the editor. */
  private readonly openId   = toSignal(this.route.queryParamMap);

  /** Every model's content, as stored in the database. */
  private readonly stored = signal<Record<string, PersistedModel>>({});
  readonly error = signal<string | null>(null);
  /** The first load has finished (successfully or not), so the page can show its real state. */
  private readonly firstLoad = signal(false);
  readonly ready = computed(() => this.explorer.loaded() && this.firstLoad());

  /** Loads the test cases again after an error. */
  retry(): void {
    void this.load(this.explorer.modelPaths().map(p => p.model.id));
  }

  private async load(ids: string[]): Promise<void> {
    try {
      const entries = await Promise.all(ids.map(id => this.fetchModel(id)));
      this.stored.set(Object.fromEntries(entries.map(m => [m.id, m])));
      this.error.set(null);
    } catch {
      this.error.set('The test cases could not be loaded. Check your connection and retry.');
    } finally {
      this.firstLoad.set(true);
    }
  }

  /** Model id -> (test case id -> reasons) for stale generated tests. */
  private readonly staleByModel = signal<Record<string, Record<string, StaleReason[]>>>({});

  private async fetchModel(id: string): Promise<PersistedModel> {
    const [model, testCases, stale] = await Promise.all([
      this.api.getModel(id), this.api.modelTestCases(id),
      // A model the check cannot run on still lists its tests.
      this.api.staleTests(id).catch(() => []),
    ]);
    this.staleByModel.update(s => ({
      ...s, [id]: Object.fromEntries(stale.map(x => [x.testCaseId, x.reasons])),
    }));
    return { ...fromRemote(model, testCases, id, '', null), id };
  }

  /** Why a row's test is stale; empty when it is not. */
  staleReasons(row: TestRow): StaleReason[] {
    return this.staleByModel()[row.modelId]?.[row.test.id] ?? [];
  }

  staleText(row: TestRow): string {
    return this.staleReasons(row).map(r => r.message).join('; ');
  }

  private async reloadModel(id: string): Promise<void> {
    try {
      const model = await this.fetchModel(id);
      this.stored.update(s => ({ ...s, [id]: model }));
    } catch {
      this.error.set('The test cases could not be loaded.');
    }
  }

  // ── Filters, sorting, grouping ────────────────────────────────────────────
  private readonly saved = readJson<Partial<ViewPrefs>>(VIEW_KEY);

  readonly filters = signal<TestCaseFilters>({ ...EMPTY_FILTERS, ...this.saved?.filters });
  readonly sort    = signal<SortState>(this.saved?.sort ?? DEFAULT_SORT);
  readonly groupBy = signal<GroupKey>(this.saved?.groupBy ?? 'none');
  /** Keys of collapsed groups; reset when the grouping changes. */
  readonly collapsed = signal<ReadonlySet<string>>(new Set());

  readonly categoryFilters: TestCategory[] = CATEGORY_ORDER;
  readonly polarityFilters: TestCaseFilters['polarity'][] = ['all', 'positive', 'negative'];
  readonly linkFilters: { value: LinkFilter; label: string }[] = [
    { value: 'all',           label: 'Any links' },
    { value: 'implemented',   label: 'Has implementation' },
    { value: 'unimplemented', label: 'No implementation' },
    { value: 'backlog',       label: 'Has backlog item' },
    { value: 'none',          label: 'No links' },
  ];
  readonly sortColumns: { key: SortKey; label: string; width: string | null }[] = [
    { key: 'ref',       label: 'ID',        width: '118px' },
    { key: 'component', label: 'Component', width: '130px' },
    { key: 'feature',   label: 'Scenario',  width: '130px' },
    { key: 'model',     label: 'Model',     width: '130px' },
    { key: 'name',      label: 'Test Case', width: null },
    { key: 'category',  label: 'Category',  width: '100px' },
    { key: 'polarity',  label: 'Type',      width: '78px' },
  ];
  readonly groupOptions: { value: GroupKey; label: string }[] = [
    { value: 'none',      label: 'No grouping' },
    { value: 'project',   label: 'Project' },
    { value: 'component', label: 'Component' },
    { value: 'feature',   label: 'Scenario' },
    { value: 'model',     label: 'Model' },
    { value: 'state',     label: 'State' },
    { value: 'category',  label: 'Category' },
    { value: 'polarity',  label: 'Type' },
  ];

  constructor() {
    // The project is chosen in the left drawer.
    effect(() => {
      const id = this.scope.projectId() ?? 'all';
      untracked(() => { if (this.filters().projectId !== id) this.setProject(id); });
    });
    effect(() => {
      const ids = this.explorer.modelPaths().map(p => p.model.id);
      untracked(() => void this.load(ids));
    });
    effect(() => {
      const id = this.openId()?.get('open');
      const row = id ? this.allRows().find(r => r.test.id === id) : undefined;
      if (!row) return;
      untracked(() => {
        this.editRow(row);
        void this.router.navigate([], {
          queryParams: { open: null }, queryParamsHandling: 'merge', replaceUrl: true,
        });
      });
    });
    effect(() => {
      writeJson(VIEW_KEY, {
        filters: this.filters(), sort: this.sort(), groupBy: this.groupBy(),
      } satisfies ViewPrefs);
    });
  }

  readonly projects = computed(() =>
    this.explorer.projects().map(p => ({ id: p.id, name: p.name })));

  readonly selectedProjectName = computed(() => {
    const id = this.filters().projectId;
    if (id === 'all') return 'All projects';
    return this.projects().find(p => p.id === id)?.name ?? 'All projects';
  });

  /**
   * Join the Explorer hierarchy with stored model content so every test case
   * carries its full Component > Feature > Model path.
   */
  readonly allRows = computed<TestRow[]>(() => {
    const stored = this.stored();
    return this.explorer.modelPaths().flatMap(path => {
      const model = stored[path.model.id];
      if (!model) return [];
      const prefix = testRefPrefix(model.name);
      return model.nodes.flatMap(node =>
        (node.tests ?? []).map(test => ({
          projectId: path.projectId,
          projectName: path.projectName,
          componentId: path.componentId,
          componentName: path.componentName,
          featureId: path.featureId,
          featureName: path.featureName,
          modelId: path.model.id,
          modelName: model.name,
          stateLabel: singleLine(node.label),
          nodeId: node.id,
          ref: `${prefix}_${test.seq}`,
          test,
        })),
      );
    });
  });

  readonly projectCounts = computed(() => {
    const counts = new Map<string, number>();
    for (const r of this.allRows()) counts.set(r.projectId, (counts.get(r.projectId) ?? 0) + 1);
    return counts;
  });

  readonly facets = computed(() => facetOptions(this.allRows(), this.filters()));

  /** Filtered and sorted — the set that is shown, counted and exported. */
  readonly rows = computed(() => sortRows(filterRows(this.allRows(), this.filters()), this.sort()));

  readonly groups = computed(() => groupRows(this.rows(), this.groupBy()));

  readonly gridLines = computed(() => toGridLines(this.groups(), this.groupBy(), this.collapsed()));
  readonly staleTextFn = (row: TestRow): string => this.staleText(row);
  readonly summaryFn = (row: TestRow): string => this.summary(row.test);

  showPath(row: TestRow): void {
    void this.router.navigate(['/models', row.modelId], { queryParams: { highlight: row.test.id } });
  }

  readonly activeFilters = computed(() => activeFilterCount(this.filters()));

  patchFilters(changes: Partial<TestCaseFilters>): void {
    this.filters.update(f => ({ ...f, ...changes }));
  }

  /** Picking a level clears the levels below it, which may no longer exist under it. */
  /** From the project select: the choice is shared with coverage and traceability. */
  chooseProject(id: string): void {
    this.scope.projectId.set(id === 'all' ? null : id);
    this.setProject(id);
  }

  setProject(id: string): void {
    this.patchFilters({ projectId: id, componentId: 'all', featureId: 'all', modelId: 'all' });
  }
  setComponent(id: string): void { this.patchFilters({ componentId: id, featureId: 'all', modelId: 'all' }); }
  setFeature(id: string):   void { this.patchFilters({ featureId: id, modelId: 'all' }); }
  setModel(id: string):     void { this.patchFilters({ modelId: id }); }

  toggleCategory(c: TestCategory): void {
    const cur = this.filters().categories;
    this.patchFilters({ categories: cur.includes(c) ? cur.filter(x => x !== c) : [...cur, c] });
  }

  clearFilters(): void { this.filters.set(EMPTY_FILTERS); }

  sortBy(key: SortKey): void { this.sort.update(s => toggleSort(s, key)); }

  ariaSort(key: SortKey): 'ascending' | 'descending' | 'none' {
    const s = this.sort();
    if (s.key !== key) return 'none';
    return s.dir === 'asc' ? 'ascending' : 'descending';
  }

  setGroupBy(g: GroupKey): void {
    this.groupBy.set(g);
    this.collapsed.set(new Set());
  }

  isCollapsed(key: string): boolean { return this.collapsed().has(key); }

  toggleGroup(key: string): void {
    this.collapsed.update(set => {
      const next = new Set(set);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  }

  collapseAll(): void { this.collapsed.set(new Set(this.groups().map(g => g.key))); }
  expandAll():   void { this.collapsed.set(new Set()); }

  // ── Summary ────────────────────────────────────────────────────────────────
  readonly positiveCount = computed(() => this.rows().filter(r => r.test.polarity === 'positive').length);
  readonly negativeCount = computed(() => this.rows().filter(r => r.test.polarity === 'negative').length);
  readonly modelCount    = computed(() => new Set(this.rows().map(r => r.modelId)).size);
  readonly implementedCount = computed(() =>
    this.rows().filter(r => !!r.test.implementationUrl?.trim()).length);

  linkOf(e: unknown): LinkFilter { return (fv.str(e) || 'all') as LinkFilter; }
  groupOf(e: unknown): GroupKey { return (fv.str(e) || 'none') as GroupKey; }
  polarityOf(e: unknown): TestCaseFilters['polarity'] { return (fv.str(e) || 'all') as TestCaseFilters['polarity']; }
  cap(text: string): string { return text.charAt(0).toUpperCase() + text.slice(1); }

  readonly resultLabel = resultLabel;
  implHref(t: StateTest):    string | null { return safeExternalUrl(t.implementationUrl); }
  backlogHref(t: StateTest): string | null { return safeExternalUrl(t.backlogUrl); }

  /** One-line Given/When/Then digest. */
  summary(test: StateTest): string {
    const part = (kw: string, body: string) => {
      const first = body.split('\n').map(l => l.trim()).find(Boolean);
      return first ? `${kw} ${first}` : '';
    };
    return [part('Given', test.given), part('When', test.when), part('Then', test.then)]
      .filter(Boolean).join('  ·  ') || 'No steps yet';
  }

  // ── Gherkin overlay (double-click a row) ──────────────────────────────────
  readonly editingIds = signal<{ modelId: string; nodeId: string; testId: string } | null>(null);

  readonly editing = computed(() => {
    const ids = this.editingIds();
    if (!ids) return null;
    const model = this.stored()[ids.modelId];
    const node  = model?.nodes.find(n => n.id === ids.nodeId);
    const test  = node?.tests?.find(t => t.id === ids.testId);
    if (!model || !node || !test) return null;
    return {
      test,
      stateName: `${model.name} › ${singleLine(node.label)}`,
      ref: `${testRefPrefix(model.name)}_${test.seq}`,
      projectId: this.explorer.modelPaths().find(p => p.model.id === ids.modelId)?.projectId ?? null,
    };
  });

  editRow(row: TestRow): void {
    this.editingIds.set({ modelId: row.modelId, nodeId: row.nodeId, testId: row.test.id });
  }

  closeEditor(): void { this.editingIds.set(null); }

  /** Writes the edited test through the API, keeping its other assignments. */
  async saveTest(changes: TestDraft): Promise<void> {
    const ids = this.editingIds();
    if (!ids) return;
    const test = this.editing()?.test;
    this.closeEditor();
    if (!test) return;
    try {
      const current = await this.api.getTestCase(test.id);
      const input = {
        ...testToInput({ ...test, ...changes }, ids.modelId, ids.nodeId),
        assignments: current.assignments.map(({ testCaseId: _id, ...a }) => a),
      };
      await this.api.replaceTestCase(current.id, current.version, input);
      await this.reloadModel(ids.modelId);
      this.toasts.show({ type: 'success', message: 'The test case was saved.' });
    } catch {
      this.toasts.show({ type: 'error', message: 'The test case could not be saved. Try again.' });
    }
  }

  async removeRow(row: TestRow): Promise<void> {
    try {
      await this.api.deleteTestCase(row.test.id);
      await this.reloadModel(row.modelId);
      this.toasts.show({ type: 'success', message: `Test case ${row.ref} was removed.` });
    } catch {
      this.toasts.show({ type: 'error', message: `Test case ${row.ref} could not be removed. Try again.` });
    }
  }

  // ── Result import ──────────────────────────────────────────────────────────
  /** Opens the import dialog (a Material dialog, loaded on first use). */
  async openImport(): Promise<void> {
    const { ImportResultsDialogComponent } = await import('../../test-results/import-results-dialog');
    const data: ImportResultsDialogData = {
      projects: this.projects().map(p => ({ id: p.id, name: p.name })),
      projectId: this.importProject(),
      imported: () => this.onImported(),
    };
    const ref = this.dialog.open(ImportResultsDialogComponent, { data, width: '37.5rem' });
    await firstValueFrom(ref.afterClosed(), { defaultValue: undefined });
  }

  /** The project filter, if one is chosen, preselects the import's project. */
  readonly importProject = computed(() => {
    const id = this.filters().projectId;
    return id === 'all' ? null : id;
  });

  /** New results change the badges: reload what is shown. */
  onImported(): void {
    void this.load(Object.keys(this.stored()));
    this.toasts.show({ type: 'success', message: 'Test results were imported.' });
  }

  // ── Export ─────────────────────────────────────────────────────────────────
  exportGherkin(): void {
    const rows = this.rows();
    if (!rows.length) return;
    const byModel = new Map<string, TestRow[]>();
    for (const r of rows) {
      const list = byModel.get(r.modelName) ?? [];
      list.push(r);
      byModel.set(r.modelName, list);
    }

    const text = [...byModel.entries()].map(([modelName, list]) => {
      const scenarios = list.map(r => [
        `  @${r.test.category} @${r.test.polarity} @id:${r.ref} @tm-${r.test.id}`,
        `  # ${r.componentName} > ${r.featureName} > ${r.stateLabel}`,
        `  Scenario: ${r.test.name}`,
        ...gherkinClause('Given', r.test.given),
        ...gherkinClause('When',  r.test.when),
        ...gherkinClause('Then',  r.test.then),
      ].join('\n')).join('\n\n');
      return `Feature: ${modelName}\n\n${scenarios}\n`;
    }).join('\n');

    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'test-cases.feature';
    a.click();
    URL.revokeObjectURL(url);
    this.toasts.show({ type: 'success', message: `Exported ${rows.length} test cases as test-cases.feature.` });
  }
}
