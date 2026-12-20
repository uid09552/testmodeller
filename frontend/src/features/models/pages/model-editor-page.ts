import {
  ChangeDetectionStrategy, Component, computed, effect, HostListener,
  inject, OnInit, signal, untracked,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { Router, ActivatedRoute, RouterLink } from '@angular/router';
import { CanvasComponent } from '../components/canvas/canvas';
import { PropertiesPanelComponent } from '../components/properties-panel/properties-panel';
import { TestCasesPanelComponent } from '../components/test-cases-panel/test-cases-panel';
import { BottomPanelComponent } from '../components/bottom-panel/bottom-panel';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatDialog } from '@angular/material/dialog';
import { MatDividerModule } from '@angular/material/divider';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTabsModule } from '@angular/material/tabs';
import { firstValueFrom } from 'rxjs';
import { AiButtonComponent } from '../../../shared/components/ai-button/ai-button';
import { ChatWindowComponent } from '../../../shared/components/chat-window/chat-window';
import { AiChatComponent } from '../components/ai-chat/ai-chat';
import { ModelTableComponent } from '../components/model-table/model-table';
import { AiChatStore } from '../state/ai-chat.store';
import { ModelEditorStore } from '../state/model-editor.store';
import { OrgApi } from '../../../core/api/org-api';
import { ModelPersistenceService } from '../state/model-persistence';
import { ExplorerStore } from '../../explorer/state/explorer.store';
import { EDITOR_PROJECT_ID } from '../../threat-model/state/project-threats';
import { ToastService } from '../../../core/ui/toast';
import { fv } from '../../../core/ui/form-events';
import { StatusPillComponent } from '../../../shared/components/status-pill/status-pill';
import { ConfirmService } from '../../../core/ui/confirm';
import type { GenerateDialogData, GenerateDialogResult } from '../components/generate-dialog/generate-dialog';
import type { HistoryDialogData, HistoryDialogResult } from '../components/history-dialog/history-dialog';
import type { Variable } from '../../../core/api/api.types';
import type { VariablesDialogData } from '../components/variables-dialog/variables-dialog';
import { readJson, writeJson } from '../../../core/persistence/local-store';

function clamp(v: number, min: number, max: number): number {
  return Math.min(Math.max(v, min), max);
}

/** The panes of the editor's right column, in the order they are shown. */
export type SideTab = 'tests' | 'properties';
export type EditorMode = 'edit' | 'present' | 'table';

@Component({
  selector: 'tm-model-editor-page',
  imports: [CanvasComponent, TestCasesPanelComponent, PropertiesPanelComponent, BottomPanelComponent, AiButtonComponent, ChatWindowComponent, AiChatComponent, ModelTableComponent,
    MatButtonModule, MatButtonToggleModule, MatDividerModule, MatIconModule, MatMenuModule, MatProgressSpinnerModule, MatTabsModule, RouterLink, StatusPillComponent],
  // Each editor instance gets its own stores. The chat store is here, not in
  // the chat window, so the transcript survives closing the window.
  providers: [
    ModelEditorStore, ModelPersistenceService, AiChatStore,
    // The open model's project, for the threats its test cases may cover (ADR 0016).
    {
      provide: EDITOR_PROJECT_ID,
      useFactory: () => {
        const explorer = inject(ExplorerStore);
        const params = toSignal(inject(ActivatedRoute).paramMap);
        return computed(() => {
          const id = params()?.get('modelId');
          return explorer.modelPaths().find(p => p.model.id === id)?.projectId ?? null;
        });
      },
    },
  ],
  templateUrl: './model-editor-page.html',
  styleUrl: './model-editor-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ModelEditorPageComponent implements OnInit {
  readonly store = inject(ModelEditorStore);
  readonly chat  = inject(AiChatStore);
  readonly chatIcon = 'chat';
  /** Whether the AI assistant window is open; its button is the last action of the editor strip. */
  readonly aiOpen = signal(false);
  private readonly remote   = inject(ModelPersistenceService);
  private readonly api      = inject(OrgApi);
  private readonly explorer = inject(ExplorerStore);
  private readonly route    = inject(ActivatedRoute);
  private readonly router   = inject(Router);
  private readonly confirm  = inject(ConfirmService);

  // Panel collapse — gives the canvas full width/height on demand.
  readonly propsCollapsed  = signal(false);
  readonly bottomCollapsed = this.store.bottomCollapsed;

  /**
   * Which pane the right column shows (docs/specification/06-ui.md). Test
   * cases are the default: they are what the tool is for.
   */
  readonly sideTab = signal<SideTab>('tests');

  // ── View mode (?view=present|table) ──────────────────────────────────────
  private readonly queryParams = toSignal(this.route.queryParamMap, { requireSync: true });
  /** Edit on the canvas, present read-only, or edit as tables (NFR-004). */
  readonly mode = computed<EditorMode>(() => {
    const v = this.queryParams().get('view');
    return v === 'present' || v === 'table' ? v : 'edit';
  });

  setMode(mode: EditorMode): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { view: mode === 'edit' ? null : mode },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.mode() === 'present') this.setMode('edit');
  }

  showTab(tab: SideTab): void {
    this.sideTab.set(tab);
    this.propsCollapsed.set(false);
  }

  /**
   * The canvas asked to show a state's test cases: open the right column on the
   * Test Cases tab, then let the panel scroll them into view.
   */
  revealTests(): void {
    this.showTab('tests');
    this.store.focusTests();
  }

  // ── Resizable panels ───────────────────────────────────────────────────────
  private static readonly PROPS_MIN = 160;
  private static readonly PROPS_MAX = 620;
  private static readonly BOTTOM_MIN = 72;
  private static readonly BOTTOM_MAX = 680;
  private static readonly LAYOUT_KEY = 'editor-layout';

  readonly propsWidth   = signal(240);
  readonly bottomHeight = signal(150);

  /** Which splitter is being dragged, with its starting geometry. */
  private resizing: { axis: 'x' | 'y'; start: number; origin: number } | null = null;

  // Bound as custom properties rather than grid-template so the responsive
  // breakpoint in the stylesheet can still restructure the grid (an inline
  // grid-template would override it). Collapse is folded in here because an
  // inline value also beats a class rule.
  readonly propsWidthPx = computed(() =>
    `${this.propsCollapsed() ? 0 : this.propsWidth()}px`);

  readonly bottomHeightPx = computed(() =>
    `${this.bottomCollapsed() ? 37 : this.bottomHeight()}px`);

  startResizeProps(e: MouseEvent): void {
    e.preventDefault();
    this.resizing = { axis: 'x', start: e.clientX, origin: this.propsWidth() };
  }

  startResizeBottom(e: MouseEvent): void {
    e.preventDefault();
    this.resizing = { axis: 'y', start: e.clientY, origin: this.bottomHeight() };
  }

  @HostListener('document:mousemove', ['$event'])
  onResizeMove(e: MouseEvent): void {
    const r = this.resizing;
    if (!r) return;
    e.preventDefault();
    if (r.axis === 'x') {
      // Dragging left widens the panel, so the delta is inverted.
      const next = r.origin - (e.clientX - r.start);
      this.propsWidth.set(clamp(next, ModelEditorPageComponent.PROPS_MIN,
                                      ModelEditorPageComponent.PROPS_MAX));
    } else {
      const next = r.origin - (e.clientY - r.start);
      this.bottomHeight.set(clamp(next, ModelEditorPageComponent.BOTTOM_MIN,
                                        ModelEditorPageComponent.BOTTOM_MAX));
    }
  }

  @HostListener('document:mouseup')
  onResizeEnd(): void {
    if (!this.resizing) return;
    this.resizing = null;
    writeJson(ModelEditorPageComponent.LAYOUT_KEY, {
      props: this.propsWidth(), bottom: this.bottomHeight(),
    });
  }

  /** Double-clicking a splitter restores its default size. */
  resetPropsWidth():   void { this.propsWidth.set(280);   this.onResizeEnd(); }
  resetBottomHeight(): void { this.bottomHeight.set(180); this.onResizeEnd(); }

  readonly saving        = signal(false);
  readonly savedAt       = signal<Date | null>(null);

  /** The feature the open model belongs to, as the database has it. */
  readonly featureId   = this.remote.featureId;
  /** What the stored copy is up to; the template shows failures. */
  readonly saveState   = this.remote.state;
  readonly saveError   = this.remote.error;
  /** The id this editor persists under; null while loading, so autosave is off. */
  private readonly modelId = signal<string | null>(null);
  /** For the Simulate tab of the bottom panel. */
  readonly openModelId = this.modelId.asReadonly();

  /** Route id the editor is currently showing, so a re-run is a no-op. */
  private readonly loadedRouteId = signal<string | null | undefined>(undefined);

  // Route parameters as signals: they emit synchronously, so the first value
  // is available before the first render.
  private readonly routeParams = toSignal(this.route.paramMap, { requireSync: true });

  constructor() {
    // Follow the route: opening another model from the tree reuses this
    // component, so this is what loads it.
    effect(() => {
      const routeId = this.routeParams().get('modelId');
      // Only the route is a dependency; everything the load touches is read
      // and written outside the reactive context.
      untracked(() => this.openRouteModel(routeId));
    });

    // Autosave: any change to model content is scheduled for storage.
    effect(() => {
      const nodes = this.store.nodes();
      const edges = this.store.edges();
      const name  = this.store.name();
      this.store.scenarioDesc();
      this.store.description();
      this.store.modelStatus();

      const id = this.modelId();
      if (!id) return;

      this.remote.schedule(this.store.toPersisted(id));
      this.explorer.syncModelStats(id, {
        name,
        status: this.store.modelStatus(),
        states: nodes.length,
        transitions: edges.length,
      });
    });

    effect(() => {
      if (this.remote.state() === 'saved') this.store.clearDirty();
    });

    // Transition coverage comes from the server for the saved model: fetched
    // when the overlay shows transitions, and again after every save.
    effect(() => {
      const id = this.modelId();
      const wanted = this.store.showTransitionGaps();
      const saved = this.remote.state() === 'saved';
      if (!id || !wanted || !saved) return;
      untracked(() => void this.loadCoverage(id));
    });

    // Stale generated tests: on open and after every save, i.e. whenever the
    // stored model is what the server would check.
    effect(() => {
      const id = this.modelId();
      if (!id || this.remote.state() !== 'saved') return;
      untracked(() => void this.loadStale(id));
    });
  }

  ngOnInit(): void {
    const saved = readJson<{ props: number; bottom: number }>(
      ModelEditorPageComponent.LAYOUT_KEY,
    );
    if (saved) {
      this.propsWidth.set(clamp(saved.props, ModelEditorPageComponent.PROPS_MIN,
                                             ModelEditorPageComponent.PROPS_MAX));
      this.bottomHeight.set(clamp(saved.bottom, ModelEditorPageComponent.BOTTOM_MIN,
                                                ModelEditorPageComponent.BOTTOM_MAX));
    }
  }

  /**
   * Loads the model the route points at.
   *
   * Picking another model in the tree only changes the route parameter, and
   * Angular reuses this component for that, so the load has to follow the
   * route rather than run once on init — otherwise the editor keeps showing
   * the model that was open before.
   */
  private async loadStale(id: string): Promise<void> {
    try {
      const list = await this.api.staleTests(id);
      if (this.modelId() === id) this.store.setStaleTests(list);
    } catch {
      // Not knowing is not the same as stale: keep the last answer.
    }
  }

  private async loadCoverage(id: string): Promise<void> {
    try {
      const c = await this.api.modelCoverage(id);
      if (this.modelId() !== id) return;
      this.store.setTransitionCoverage({
        ...c.transitions, uncoveredTransitionIds: c.uncoveredTransitionIds ?? [],
      });
    } catch {
      // Shown as unavailable rather than as zero.
      if (this.modelId() === id) this.store.setTransitionCoverage(null);
    }
  }

  private openRouteModel(routeId: string | null): void {
    if (routeId === this.loadedRouteId()) return;
    this.loadedRouteId.set(routeId);

    // Stop autosave first, so nothing is saved against the wrong model while
    // the new one loads.
    this.modelId.set(null);
    this.store.reset();
    this.store.clearDirty();
    this.savedAt.set(null);

    // The transcript goes with the old model: its proposals belong to that feature.
    this.chat.clear();

    if (!routeId) {
      void this.router.navigate(['/explorer']);
      return;
    }
    this.chat.setContext({ localModelId: routeId, modelName: null });

    // Autosave stays off until the stored copy is here, or an empty canvas
    // could be saved over it.
    void this.remote.open(routeId).then(loaded => {
      if (this.loadedRouteId() !== routeId || !loaded) return;   // moved on, or failed
      this.store.loadFrom(loaded);
      this.modelId.set(routeId);
      // `?highlight=<testCaseId>` from the Test Cases page or the matrix.
      const highlight = this.route.snapshot.queryParamMap.get('highlight');
      if (highlight) this.store.showPath(highlight);
    });
  }

  /** After a conflict: take the other version. */
  async takeTheirs(): Promise<void> {
    const loaded = await this.remote.takeTheirs();
    if (loaded) this.store.loadFrom(loaded);
  }

  keepMine(): Promise<void> { return this.remote.keepMine(); }

  readonly fv = fv;
  readonly generateIcon = 'play_arrow';
  readonly icons = {
    error: 'error', success: 'check_circle', save: 'save', trash: 'delete',
    bottomPanel: 'dock_to_bottom', sidePanel: 'dock_to_right',
  };

  private readonly dialog = inject(MatDialog);
  private readonly toasts = inject(ToastService);

  /**
   * "Generate test cases" (06-ui.md): saves pending edits first, because
   * generation reads the stored model, then reloads the test cases it stored.
   */
  async openGenerate(): Promise<void> {
    const id = this.modelId();
    if (!id) return;
    if (this.store.dirty()) await this.save();
    // Loaded on first use: the dialog is not part of the editor's own chunk.
    const { GenerateDialogComponent } = await import('../components/generate-dialog/generate-dialog');
    const ref = this.dialog.open<unknown, GenerateDialogData, GenerateDialogResult | null | undefined>(GenerateDialogComponent, {
      data: { modelId: id, modelName: this.store.name() },
      width: 'var(--tm-size-180)',
    });
    const result = await firstValueFrom(ref.afterClosed());
    if (!result?.saved.length) return;
    const loaded = await this.remote.open(id);
    if (loaded && this.modelId() === id) this.store.loadFrom(loaded);
    this.toasts.show({
      type: 'success',
      message: `${result.saved.length} test case${result.saved.length === 1 ? '' : 's'} generated and saved.`,
    });
  }

  readonly historyIcon = 'history';

  /** The variables and their partitions (test data, ADR 0026). */
  async openVariables(): Promise<void> {
    const { VariablesDialogComponent } = await import('../components/variables-dialog/variables-dialog');
    const ref = this.dialog.open<unknown, VariablesDialogData, Variable[] | null | undefined>(VariablesDialogComponent, {
      data: { variables: this.store.variables() },
      width: 'var(--tm-size-190)',
    });
    const variables = await firstValueFrom(ref.afterClosed());
    if (variables) this.store.setVariables(variables);
  }

  /** Version history: compare with the current model, restore. A restore reloads the model. */
  async openHistory(): Promise<void> {
    const id = this.modelId();
    if (!id) return;
    // Versions are of the saved model, so pending edits are saved first.
    if (this.store.dirty()) await this.save();
    const { HistoryDialogComponent } = await import('../components/history-dialog/history-dialog');
    const ref = this.dialog.open<unknown, HistoryDialogData, HistoryDialogResult | null | undefined>(HistoryDialogComponent, {
      data: { modelId: id, modelName: this.store.name() },
      width: 'var(--tm-size-190)',
    });
    const result = await firstValueFrom(ref.afterClosed());
    if (!result?.restored) return;
    const loaded = await this.remote.open(id);
    if (loaded && this.modelId() === id) this.store.loadFrom(loaded);
    this.toasts.show({ type: 'success', message: 'Version restored.' });
  }

  async save(): Promise<void> {
    this.saving.set(true);
    const id = this.modelId();
    if (id) {
      this.remote.schedule(this.store.toPersisted(id));
      const stored = await this.remote.flush();
      if (stored) {
        this.store.clearDirty();
        this.savedAt.set(new Date());
      }
    }
    this.saving.set(false);
  }

  toggleProps():  void { this.propsCollapsed.update(v => !v); }
  toggleBottom(): void { this.bottomCollapsed.update(v => !v); }

  /** Asks first (shared confirm helper, danger variant), then deletes the model. */
  async requestDelete(): Promise<void> {
    const sure = await this.confirm.danger(
      'Delete this model?',
      `"${this.store.name()}" and its ${this.store.nodes().length} states and `
        + `${this.store.edges().length} transitions will be permanently removed. This cannot be undone.`,
      'Delete model',
    );
    if (sure) await this.deleteModel();
  }

  private async deleteModel(): Promise<void> {
    const id = this.modelId();
    if (id) {
      this.modelId.set(null);   // stop autosave
      const path = this.explorer.modelPaths().find(p => p.model.id === id);
      try {
        await this.remote.remove();
      } catch {
        return;   // not deleted: stay, the model is still there
      }
      if (path) this.explorer.removeModel(path.projectId, path.componentId, path.featureId, id);
    }
    await this.router.navigate(['/explorer']);
  }
}
