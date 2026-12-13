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
  StateTest, gherkinClause, safeExternalUrl, resultLabel,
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
import type { CiConnectionDialogData } from '../../test-results/ci-connection-dialog';
import type { ImportResultsDialogData } from '../../test-results/import-results-dialog';
import {
  EMPTY_COLUMNS, EMPTY_FILTERS, FILTER_COLUMNS, GROUP_OPTIONS, GroupKey, PAGE_SIZE, SortKey, SortState,
  TestCaseFilters, TestRow, activeFilterCount, filterParams, sortParam, toTestRow, toggleSort,
} from '../state/test-case-view';
import type { TestField, TestValue } from '../../../core/api/org-api';
import { TestCaseGridComponent } from '../components/test-case-grid/test-case-grid';
import { ColumnFilterComponent } from '../components/column-filter/column-filter';
import { ContextMenuComponent } from '../../../shared/components/context-menu/context-menu';
import { ConfirmService } from '../../../core/ui/confirm';
import { SavedViewsComponent } from '../../../shared/components/saved-views/saved-views';
import type { TestCase, TestCaseInput } from '../../../core/api/api.types';
import { BULK_STATUSES, MAX_TAG_LENGTH, withStatus, withTag, withoutTag } from '../state/test-case-bulk';
import type { MenuAction } from '../../../shared/components/context-menu/context-menu';

/** Table layout the user chose; remembered across visits (per browser). */
interface ViewPrefs {
  filters: TestCaseFilters;
  sort: SortState;
  groupBy: GroupKey;
}

const VIEW_KEY = 'test-cases:view:v2';
const DEFAULT_SORT: SortState = { key: 'ref', dir: 'asc' };
/** The Gherkin export reads the matches page by page, up to this many. */
const EXPORT_MAX = 2000;
const SEARCH_DELAY_MS = 250;

@Component({
  selector: 'tm-test-case-list-page',
  imports: [ContextMenuComponent, SavedViewsComponent, 
    MatButtonModule, MatButtonToggleModule, MatFormFieldModule, MatIconModule, MatInputModule,
    MatProgressSpinnerModule, MatRadioModule, MatSelectModule,
    EmptyStateComponent, KpiComponent, MessageBarComponent, PageHeaderComponent,
    TestCaseDialogComponent, TestCaseGridComponent, ColumnFilterComponent,
  ],
  templateUrl: './test-case-list-page.html',
  styleUrl: './test-case-list-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TestCaseListPageComponent {
  private readonly dialog   = inject(MatDialog);
  private readonly toasts   = inject(ToastService);
  private readonly confirm  = inject(ConfirmService);
  private readonly menu     = viewChild(ContextMenuComponent);

  /** The ticked rows and the heading of the open menu. */
  readonly selected = signal<TestRow[]>([]);
  readonly menuHeading = signal('');

  /**
   * Deletes the ticked test cases at once and offers *Undo* (ADR 0074): no confirmation, because it can be undone.
   * Says how many went and how many did not.
   */
  async removeMany(rows: TestRow[]): Promise<void> {
    const gone: string[] = [];
    for (const r of rows) {
      try { await this.api.deleteTestCase(r.test.id); gone.push(r.test.id); } catch { /* counted below */ }
    }
    this.grid()?.clearSelection();
    this.selected.set([]);
    this.grid()?.reload();
    const failed = rows.length - gone.length;
    if (failed) {
      this.toasts.show({ type: 'warning', message: `${gone.length} of ${rows.length} test cases deleted, ${failed} could not be. Try again.` });
      if (!gone.length) return;
    }
    this.offerUndo(gone, `${gone.length} test cases were deleted.`);
  }

  /** The toast with *Undo*; undoing restores each test case with its id, assignments and results. */
  private offerUndo(ids: string[], message: string): void {
    this.toasts.show({
      type: 'success', message,
      action: { label: 'Undo', run: () => void this.undoDelete(ids) },
    });
  }

  private async undoDelete(ids: string[]): Promise<void> {
    let failed = 0;
    for (const id of ids) {
      try { await this.api.restoreTestCase(id); } catch { failed++; }
    }
    this.grid()?.reload();
    this.toasts.show(failed
      ? { type: 'error', message: `${ids.length - failed} of ${ids.length} test cases restored, ${failed} could not be. A deleted test case can be restored for 15 minutes, and only while its feature exists.` }
      : { type: 'success', message: ids.length === 1 ? 'The test case is back.' : `${ids.length} test cases are back.` });
  }

  /** Right click (or the Menu key) on a test case: edit, show the path, copy the ID, delete. */
  rowMenu(row: TestRow, event: MouseEvent): void {
    // A right click on a ticked row, with several ticked, acts on all of them (#175).
    const ticked = this.selected();
    if (ticked.length > 1 && ticked.some(r => r.test.id === row.test.id)) {
      this.menuHeading.set(`${ticked.length} test cases selected`);
      this.menu()?.open(event, this.selectionActions(ticked));
      return;
    }
    this.menuHeading.set('');
    this.menu()?.open(event, [
      { label: 'Edit Gherkin', icon: 'edit', run: () => this.editRow(row) },
      { label: 'Duplicate', icon: 'content_copy', run: () => this.duplicateRow(row) },
      { label: 'Expand data table', icon: 'table_rows', disabled: !row.test.dataTable, run: () => this.expandRow(row) },
      { label: 'Show path on the model', icon: 'route', disabled: !row.modelId, run: () => this.showPath(row) },
      { label: `Copy ID ${row.ref}`, icon: 'tag', run: () => this.copyRef(row.ref) },
      { label: 'Delete', icon: 'delete', danger: true, divider: true, run: () => this.removeRow(row) },
    ]);
  }

  /** The *N selected* button: the same menu as a right click on a ticked row, reachable without one (#175). */
  openSelectionMenu(event: MouseEvent): void {
    const ticked = this.selected();
    if (!ticked.length) return;
    this.menuHeading.set(ticked.length === 1 ? '1 test case selected' : `${ticked.length} test cases selected`);
    this.menu()?.open(event, this.selectionActions(ticked));
  }

  /** The menu of several ticked test cases: status, tags, move, delete (#175). */
  selectionActions(rows: TestRow[]): MenuAction[] {
    const n = rows.length;
    const projects = new Set(rows.map(r => r.projectId));
    const project = projects.size === 1
      ? this.explorer.projects().find(p => p.id === rows[0].projectId) : undefined;
    const move: MenuAction[] = project
      ? project.components.map(c => ({
        label: c.name, icon: 'apps',
        children: c.features.map(f => ({ label: f.name, icon: 'description', run: () => this.moveMany(rows, f.id, f.name) })),
      }))
      : [];
    return [
      {
        label: 'Status', icon: 'flag',
        children: BULK_STATUSES.map(st => ({
          label: st.charAt(0).toUpperCase() + st.slice(1),
          run: () => this.bulkEdit(rows, tc => withStatus(tc, st), `Status ${st}`),
        })),
      },
      { label: 'Add tag…', icon: 'sell', run: () => this.bulkTag(rows, true) },
      { label: 'Remove tag…', icon: 'label_off', run: () => this.bulkTag(rows, false) },
      {
        label: 'Move to feature', icon: 'drive_file_move', disabled: move.length === 0,
        hint: projects.size > 1 ? 'One project' : undefined, children: move,
      },
      { label: `Delete ${n}`, icon: 'delete', danger: true, divider: true, run: () => this.removeMany(rows) },
    ];
  }

  private async bulkTag(rows: TestRow[], add: boolean): Promise<void> {
    const tag = await this.confirm.text(add ? 'Add a tag' : 'Remove a tag',
      `${add ? 'Added to' : 'Removed from'} ${rows.length} test cases.`, add ? 'Add tag' : 'Remove tag', 'Tag', MAX_TAG_LENGTH);
    if (!tag) return;
    await this.bulkEdit(rows, tc => (add ? withTag(tc, tag) : withoutTag(tc, tag)), add ? `Tag ${tag} added` : `Tag ${tag} removed`);
  }

  /** Saves each test case with the change; a case where `change` gives null is skipped. One toast says how it went. */
  private async bulkEdit(rows: TestRow[], change: (tc: TestCase) => TestCaseInput | null, what: string): Promise<void> {
    let done = 0, skipped = 0, failed = 0;
    for (const r of rows) {
      try {
        const tc = await this.api.getTestCase(r.test.id);
        const input = change(tc);
        if (!input) { skipped++; continue; }
        await this.api.replaceTestCase(tc.id, tc.version, input);
        done++;
      } catch { failed++; }
    }
    this.finishBulk(rows.length, done, skipped, failed, what);
  }

  private async moveMany(rows: TestRow[], featureId: string, featureName: string): Promise<void> {
    if (!(await this.confirm.ask(`Move ${rows.length} test cases?`,
      `They move to ${featureName}. Their model assignments are removed, because the models stay in the old feature.`, 'Move'))) return;
    let done = 0, skipped = 0, failed = 0;
    for (const r of rows) {
      if (r.featureId === featureId) { skipped++; continue; }
      try { await this.api.moveTestCase(r.test.id, featureId); done++; } catch { failed++; }
    }
    this.finishBulk(rows.length, done, skipped, failed, `Moved to ${featureName}`);
  }

  private finishBulk(total: number, done: number, skipped: number, failed: number, what: string): void {
    this.grid()?.clearSelection();
    this.selected.set([]);
    this.grid()?.reload();
    const extra = (skipped ? `, ${skipped} already so` : '') + (failed ? `, ${failed} failed` : '');
    this.toasts.show(failed
      ? { type: 'warning', message: `${what}: ${done} of ${total} test cases changed${extra}. Try again for the rest.` }
      : { type: 'success', message: `${what}: ${done} of ${total} test cases changed${extra}.` });
  }

  private async copyRef(ref: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(ref);
      this.toasts.show({ type: 'success', message: `Copied ${ref}.` });
    } catch {
      this.toasts.show({ type: 'warning', message: `Could not copy. The ID is ${ref}.` });
    }
  }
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

  // ── Filters, grouping and sort (the server applies them) ──────────────────
  private readonly saved = readJson<Partial<ViewPrefs>>(VIEW_KEY);

  readonly filters = signal<TestCaseFilters>({
    ...EMPTY_FILTERS, ...this.saved?.filters,
    columns: { ...EMPTY_COLUMNS, ...this.saved?.filters?.columns },
  });
  readonly sort    = signal<SortState>(this.saved?.sort ?? DEFAULT_SORT);
  readonly groupBy = signal<GroupKey>(this.saved?.groupBy ?? 'none');

  readonly filterColumns = FILTER_COLUMNS;
  readonly groupOptions = GROUP_OPTIONS;

  /** The values of one column under the filters of the other columns: an Excel-style filter list. */
  readonly facetLoader = (field: TestField) => async (): Promise<TestValue[]> =>
    (await this.api.testCaseFacet(field, filterParams(this.filters(), field))).values;

  constructor() {
    // The project is chosen in the left drawer.
    effect(() => {
      const id = this.scope.projectId();
      untracked(() => {
        const current = this.filters().columns.project;
        if (id ? !(current.length === 1 && current[0] === id) : current.length > 0) this.setColumn('project', id ? [id] : []);
      });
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
      writeJson(VIEW_KEY, {
        filters: this.filters(), sort: this.sort(), groupBy: this.groupBy(),
      } satisfies ViewPrefs);
    });
  }

  readonly projects = computed(() =>
    this.explorer.projects().map(p => ({ id: p.id, name: p.name })));

  readonly staleTextFn = (row: TestRow): string => this.staleText(row);
  readonly summaryFn = (row: TestRow): string => this.summary(row.test);

  showPath(row: TestRow): void {
    void this.router.navigate(['/models', row.modelId], { queryParams: { highlight: row.test.id } });
  }

  readonly activeFilters = computed(() => activeFilterCount(this.filters()));

  patchFilters(changes: Partial<TestCaseFilters>): void {
    this.filters.update(f => ({ ...f, ...changes }));
  }

  /** Sets the ticked values of one column; the project choice is shared with coverage and traceability. */
  setColumn(field: TestField, values: string[]): void {
    this.filters.update(f => ({ ...f, columns: { ...f.columns, [field]: values } }));
    if (field === 'project' && (values.length === 1 || values.length === 0)) {
      const id = values[0] ?? null;
      if (this.scope.projectId() !== id) this.scope.projectId.set(id);
    }
  }

  columnValues(field: TestField): string[] { return this.filters().columns[field]; }

  private searchTimer: ReturnType<typeof setTimeout> | undefined;
  /** The search box: the server is asked once typing pauses. */
  searchFor(text: string): void {
    this.searchText.set(text);
    clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => this.patchFilters({ search: text }), SEARCH_DELAY_MS);
  }
  readonly searchText = signal(this.filters().search);

  clearFilters(): void {
    clearTimeout(this.searchTimer);
    this.searchText.set('');
    this.filters.set(EMPTY_FILTERS);
    this.scope.projectId.set(null);
  }

  /** The project views are saved under: the one chosen in the drawer. */
  readonly viewProject = this.scope.projectId;

  /** What a saved view holds (ADR 0075): search, column filters without the project, sort and grouping. */
  readonly viewState = computed<Record<string, unknown>>(() => {
    const { project: _project, ...columns } = this.filters().columns;
    return { search: this.filters().search, columns, sort: this.sort(), groupBy: this.groupBy() };
  });

  /** Sets search, column filters, sort and grouping from a saved view; the project stays the one in the drawer. */
  applyView(state: Record<string, unknown>): void {
    const cols = (state['columns'] ?? {}) as Record<string, unknown>;
    const columns = { ...EMPTY_COLUMNS, project: this.filters().columns.project };
    for (const f of Object.keys(EMPTY_COLUMNS) as TestField[]) {
      const v = cols[f];
      if (f !== 'project' && Array.isArray(v)) columns[f] = v.filter((x): x is string => typeof x === 'string');
    }
    const search = typeof state['search'] === 'string' ? state['search'] : '';
    clearTimeout(this.searchTimer);
    this.searchText.set(search);
    this.filters.set({ search, columns });
    const sort = state['sort'] as Partial<SortState> | undefined;
    this.sort.set(sort?.key && (sort.dir === 'asc' || sort.dir === 'desc') ? { key: sort.key, dir: sort.dir } : DEFAULT_SORT);
    const by = state['groupBy'];
    this.groupBy.set(GROUP_OPTIONS.some(o => o.value === by) ? (by as GroupKey) : 'none');
  }

  setGroupBy(g: string): void { this.groupBy.set(g as GroupKey); }

  sortBy(key: SortKey): void { this.sort.update(s => toggleSort(s, key)); }

  onTotal(total: number): void {
    this.total.set(total);
    this.error.set(null);
  }

  onLoadFailed(): void {
    this.error.set('The test cases could not be loaded. Check your connection and retry.');
  }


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
        ref: tc.id.slice(0, 8), status: tc.status ?? 'draft', origin: tc.origin ?? 'manual',
        test: testFromApiRow(tc, 0, assignment?.modelId),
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

  /** Saves a copy of the test case in the same feature and on the same states. */
  async duplicateRow(row: TestRow): Promise<void> {
    try {
      const current = await this.api.getTestCase(row.test.id);
      const input = {
        ...testToInput({ ...row.test, name: `${row.test.name} (copy)` }, row.modelId, row.nodeId),
        assignments: current.assignments.map(({ testCaseId: _id, ...a }) => a),
      };
      await this.api.createTestCase(row.featureId, input);
      this.grid()?.reload();
      this.toasts.show({ type: 'success', message: `A copy of test case ${row.ref} was created.` });
    } catch {
      this.toasts.show({ type: 'error', message: `Test case ${row.ref} could not be duplicated. Try again.` });
    }
  }

  async expandRow(row: TestRow): Promise<void> {
    try {
      const r = await this.api.expandTestCase(row.test.id);
      this.grid()?.reload();
      const n = r.created.length;
      this.toasts.show({
        type: 'success',
        message: `${n} ${n === 1 ? 'test case' : 'test cases'} created from ${row.ref}`
          + (r.skipped > 0 ? `, ${r.skipped} already existed.` : '.'),
      });
    } catch {
      this.toasts.show({ type: 'error', message: `Test case ${row.ref} could not be expanded. Try again.` });
    }
  }

  async removeRow(row: TestRow): Promise<void> {
    try {
      await this.api.deleteTestCase(row.test.id);
      this.grid()?.reload();
      this.offerUndo([row.test.id], `Test case ${row.ref} was deleted.`);
    } catch {
      this.toasts.show({ type: 'error', message: `Test case ${row.ref} could not be deleted. Try again.` });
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

  /** Opens the CI connection dialog (FR-158), loaded on first use. */
  async openCiConnection(): Promise<void> {
    const { CiConnectionDialogComponent } = await import('../../test-results/ci-connection-dialog');
    const data: CiConnectionDialogData = {
      projects: this.projects().map(p => ({ id: p.id, name: p.name })),
      projectId: this.importProject(),
      imported: () => this.onImported(),
    };
    const ref = this.dialog.open(CiConnectionDialogComponent, { data, width: '37.5rem' });
    await firstValueFrom(ref.afterClosed(), { defaultValue: undefined });
  }

  /** The project filter, if one is chosen, preselects the import's project. */
  readonly importProject = computed(() => {
    const ids = this.filters().columns.project;
    return ids.length === 1 ? ids[0] : null;
  });

  /** New results change the badges: read what is shown again. */
  onImported(): void {
    this.grid()?.reload();
    this.toasts.show({ type: 'success', message: 'Test results were imported.' });
  }

  // ── Export ─────────────────────────────────────────────────────────────────
  /** Exports the matches of the current filters as Gherkin, the first 2,000 at most. */
  async exportGherkin(): Promise<void> {
    const query = { ...filterParams(this.filters()), ...sortParam(this.sort()) };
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
