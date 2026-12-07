import {
  ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked, viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { OrgApi, StaleReason } from '../../../core/api/org-api';
import { readJson, writeJson } from '../../../core/persistence/local-store';
import { ProjectScope } from '../../../core/layout/project-scope';
import { ExplorerStore } from '../../explorer/state/explorer.store';
import { testFromApi as testFromApiRow, testToInput } from '../../models/state/model-mapping';
import {
  StateTest, TestCategory, gherkinClause, safeExternalUrl, resultLabel,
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
  CATEGORY_ORDER, EMPTY_FILTERS, LinkFilter, PAGE_SIZE, SortKey, SortState, TestCaseFilters,
  TestRow, activeFilterCount, toQuery, toTestRow, toggleSort,
} from '../state/test-case-view';
import { RowLoader, TestCaseGridComponent } from '../components/test-case-grid/test-case-grid';

/** Table layout the user chose; remembered across visits (per browser). */
interface ViewPrefs {
  filters: TestCaseFilters;
  sort: SortState;
}

const VIEW_KEY = 'test-cases:view';
const DEFAULT_SORT: SortState = { key: 'ref', dir: 'asc' };
/** The Gherkin export reads the matches page by page, up to this many. */
const EXPORT_MAX = 2000;
const SEARCH_DELAY_MS = 250;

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
  private readonly grid     = viewChild(TestCaseGridComponent);

  readonly error = signal<string | null>(null);
  /** Number of test cases matching the filters; `null` until the first page arrived. */
  readonly total = signal<number | null>(null);
  readonly ready = computed(() => this.explorer.loaded());

  /** Loads the test cases again after an error. */
  retry(): void {
    this.error.set(null);
    this.grid()?.reload();
  }

  // ── Filters and sort (the server applies them) ────────────────────────────
  private readonly saved = readJson<Partial<ViewPrefs>>(VIEW_KEY);

  readonly filters = signal<TestCaseFilters>({ ...EMPTY_FILTERS, ...this.saved?.filters });
  readonly sort    = signal<SortState>(this.saved?.sort ?? DEFAULT_SORT);

  readonly categoryFilters: TestCategory[] = CATEGORY_ORDER;
  readonly polarityFilters: TestCaseFilters['polarity'][] = ['all', 'positive', 'negative'];
  readonly linkFilters: { value: LinkFilter; label: string }[] = [
    { value: 'all',           label: 'Any links' },
    { value: 'implemented',   label: 'Has implementation' },
    { value: 'unimplemented', label: 'No implementation' },
    { value: 'backlog',       label: 'Has backlog item' },
    { value: 'none',          label: 'No links' },
  ];

  /** The rows of the current filters and sort, 100 at a time; a new filter makes the grid start again. */
  readonly loader = computed<RowLoader>(() => {
    const query = toQuery(this.filters(), this.sort());
    return async (offset, limit) => {
      const page = await this.api.testCaseRows({ ...query, offset, limit });
      return { rows: page.items.map(toTestRow), total: page.total };
    };
  });

  constructor() {
    // The project is chosen in the left drawer.
    effect(() => {
      const id = this.scope.projectId() ?? 'all';
      untracked(() => { if (this.filters().projectId !== id) this.setProject(id); });
    });
    effect(() => {
      const id = this.openId()?.get('open');
      if (!id || !this.explorer.loaded()) return;
      untracked(() => {
        void this.openById(id);
        void this.router.navigate([], {
          queryParams: { open: null }, queryParamsHandling: 'merge', replaceUrl: true,
        });
      });
    });
    effect(() => {
      writeJson(VIEW_KEY, { filters: this.filters(), sort: this.sort() } satisfies ViewPrefs);
    });
  }

  readonly projects = computed(() =>
    this.explorer.projects().map(p => ({ id: p.id, name: p.name })));

  /** Hierarchy options from the Explorer's tree; each level only offers what is inside the levels above. */
  readonly facets = computed(() => {
    const f = this.filters();
    const paths = this.explorer.modelPaths();
    const unique = (list: { id: string; name: string }[]) =>
      [...new Map(list.map(o => [o.id, o])).values()]
        .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
    const inProject   = paths.filter(p => f.projectId === 'all' || p.projectId === f.projectId);
    const inComponent = inProject.filter(p => f.componentId === 'all' || p.componentId === f.componentId);
    const inFeature   = inComponent.filter(p => f.featureId === 'all' || p.featureId === f.featureId);
    return {
      components: unique(inProject.map(p => ({ id: p.componentId, name: p.componentName }))),
      features:   unique(inComponent.map(p => ({ id: p.featureId, name: p.featureName }))),
      models:     unique(inFeature.map(p => ({ id: p.model.id, name: p.model.name }))),
    };
  });

  readonly staleTextFn = (row: TestRow): string => this.staleText(row);
  readonly summaryFn = (row: TestRow): string => this.summary(row.test);

  showPath(row: TestRow): void {
    void this.router.navigate(['/models', row.modelId], { queryParams: { highlight: row.test.id } });
  }

  readonly activeFilters = computed(() => activeFilterCount(this.filters()));
  readonly hasMatches = computed(() => this.total() === null || this.total()! > 0);

  patchFilters(changes: Partial<TestCaseFilters>): void {
    this.filters.update(f => ({ ...f, ...changes }));
  }

  private searchTimer: ReturnType<typeof setTimeout> | undefined;
  /** The search box: the server is asked once typing pauses. */
  searchFor(text: string): void {
    this.searchText.set(text);
    clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => this.patchFilters({ search: text }), SEARCH_DELAY_MS);
  }
  readonly searchText = signal(this.filters().search);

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

  clearFilters(): void {
    clearTimeout(this.searchTimer);
    this.searchText.set('');
    this.filters.set(EMPTY_FILTERS);
  }

  sortBy(key: SortKey): void { this.sort.update(s => toggleSort(s, key)); }

  onTotal(total: number): void {
    this.total.set(total);
    this.error.set(null);
  }

  onLoadFailed(): void {
    this.error.set('The test cases could not be loaded. Check your connection and retry.');
  }

  linkOf(e: unknown): LinkFilter { return (fv.str(e) || 'all') as LinkFilter; }
  polarityOf(e: unknown): TestCaseFilters['polarity'] { return (fv.str(e) || 'all') as TestCaseFilters['polarity']; }
  cap(text: string): string { return text.charAt(0).toUpperCase() + text.slice(1); }

  readonly resultLabel = resultLabel;
  implHref(t: StateTest):    string | null { return safeExternalUrl(t.implementationUrl); }
  backlogHref(t: StateTest): string | null { return safeExternalUrl(t.backlogUrl); }

  // ── Stale generated tests: read once per model that shows up in a page ───
  private readonly staleByModel = signal<Record<string, Record<string, StaleReason[]>>>({});
  private readonly staleAsked = new Set<string>();

  /** A page arrived: ask which of its generated tests are stale, for models not asked yet. */
  async onLoaded(rows: TestRow[]): Promise<void> {
    const models = [...new Set(rows.map(r => r.modelId).filter(Boolean))]
      .filter(id => !this.staleAsked.has(id));
    if (!models.length) return;
    models.forEach(id => this.staleAsked.add(id));
    const lists = await Promise.all(models.map(async id => {
      // A model the check cannot run on still lists its tests.
      const stale = await this.api.staleTests(id).catch(() => []);
      return [id, Object.fromEntries(stale.map(x => [x.testCaseId, x.reasons]))] as const;
    }));
    this.staleByModel.update(s => ({ ...s, ...Object.fromEntries(lists) }));
    this.grid()?.redraw();
  }

  /** Why a row's test is stale; empty when it is not. */
  staleReasons(row: TestRow): StaleReason[] {
    return this.staleByModel()[row.modelId]?.[row.test.id] ?? [];
  }

  staleText(row: TestRow): string {
    return this.staleReasons(row).map(r => r.message).join('; ');
  }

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
  readonly editingRow = signal<TestRow | null>(null);

  readonly editing = computed(() => {
    const row = this.editingRow();
    if (!row) return null;
    return {
      test: row.test,
      stateName: row.modelId ? `${row.modelName} › ${row.stateLabel}` : row.featureName,
      ref: row.ref,
      projectId: row.projectId,
    };
  });

  editRow(row: TestRow): void { this.editingRow.set(row); }

  closeEditor(): void { this.editingRow.set(null); }

  /** Opens the test case a link points to, wherever it is in the list. */
  private async openById(id: string): Promise<void> {
    try {
      const tc = await this.api.getTestCase(id);
      const assignment = tc.assignments.find(a => a.stateId);
      const path = this.explorer.modelPaths().find(p =>
        assignment ? p.model.id === assignment.modelId : p.featureId === tc.featureId);
      if (!path) return;
      this.editRow({
        projectId: path.projectId, projectName: path.projectName,
        componentId: path.componentId, componentName: path.componentName,
        featureId: path.featureId, featureName: path.featureName,
        modelId: assignment ? path.model.id : '', modelName: assignment ? path.model.name : 'Not assigned',
        stateLabel: '', nodeId: assignment?.stateId ?? '',
        ref: tc.id.slice(0, 8), test: testFromApiRow(tc, 0, assignment?.modelId),
      });
    } catch {
      this.toasts.show({ type: 'error', message: 'The test case could not be opened. It may have been removed.' });
    }
  }

  /** Writes the edited test through the API, keeping its other assignments. */
  async saveTest(changes: TestDraft): Promise<void> {
    const row = this.editingRow();
    this.closeEditor();
    if (!row) return;
    try {
      const current = await this.api.getTestCase(row.test.id);
      const input = {
        ...testToInput({ ...row.test, ...changes }, row.modelId, row.nodeId),
        assignments: current.assignments.map(({ testCaseId: _id, ...a }) => a),
      };
      await this.api.replaceTestCase(current.id, current.version, input);
      this.grid()?.reload();
      this.toasts.show({ type: 'success', message: 'The test case was saved.' });
    } catch {
      this.toasts.show({ type: 'error', message: 'The test case could not be saved. Try again.' });
    }
  }

  async removeRow(row: TestRow): Promise<void> {
    try {
      await this.api.deleteTestCase(row.test.id);
      this.grid()?.reload();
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

  /** New results change the badges: read what is shown again. */
  onImported(): void {
    this.grid()?.reload();
    this.toasts.show({ type: 'success', message: 'Test results were imported.' });
  }

  // ── Export ─────────────────────────────────────────────────────────────────
  /** Exports the matches of the current filters as Gherkin, the first 2,000 at most. */
  async exportGherkin(): Promise<void> {
    const query = toQuery(this.filters(), this.sort());
    const rows: TestRow[] = [];
    try {
      let total = Infinity;
      while (rows.length < Math.min(total, EXPORT_MAX)) {
        const page = await this.api.testCaseRows({ ...query, offset: rows.length, limit: Math.min(200, PAGE_SIZE * 2) });
        total = page.total;
        if (!page.items.length) break;
        rows.push(...page.items.map(toTestRow));
      }
      if (total > EXPORT_MAX) rows.length = EXPORT_MAX;
    } catch {
      this.toasts.show({ type: 'error', message: 'The test cases could not be exported. Try again.' });
      return;
    }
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
    const more = (this.total() ?? 0) > rows.length ? ` of ${this.total()}; narrow the filters to export the rest` : '';
    this.toasts.show({ type: 'success', message: `Exported ${rows.length} test cases${more} as test-cases.feature.` });
  }
}
