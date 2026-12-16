import {
  ChangeDetectionStrategy, Component, computed, effect, inject, linkedSignal, signal, untracked, ViewContainerRef,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { NgTemplateOutlet } from '@angular/common';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSelectModule } from '@angular/material/select';
import { MatDialog } from '@angular/material/dialog';
import { TrackerStore } from '../state/tracker.store';
import { TrackerDialogComponent } from '../components/tracker-dialog/tracker-dialog';
import { fv } from '../../../core/ui/form-events';
import { AiButtonComponent } from '../../../shared/components/ai-button/ai-button';
import { EmptyStateComponent } from '../../../shared/components/empty-state/empty-state';
import { MessageBarComponent } from '../../../shared/components/message-bar/message-bar';
import { PageHeaderComponent } from '../../../shared/components/page-header/page-header';
import { ExplorerStore } from '../../explorer/state/explorer.store';
import { AssetsTabComponent } from '../components/assets-tab/assets-tab';
import { ComponentsTabComponent } from '../components/components-tab/components-tab';
import { ChatWindowComponent } from '../../../shared/components/chat-window/chat-window';
import { AiChatComponent } from '../components/ai-chat/ai-chat';
import { BaselinesTabComponent } from '../components/baselines-tab/baselines-tab';
import { ReportTabComponent } from '../components/report-tab/report-tab';
import { ControlsTabComponent } from '../components/controls-tab/controls-tab';
import { FlowsTabComponent } from '../components/flows-tab/flows-tab';
import { DescriptionTabComponent } from '../components/description-tab/description-tab';
import { OverviewTabComponent } from '../components/overview-tab/overview-tab';
import { RisksTabComponent } from '../components/risks-tab/risks-tab';
import { SecurityTestsTabComponent } from '../components/security-tests-tab/security-tests-tab';
import { ThreatDiagramComponent } from '../components/threat-diagram/threat-diagram';
import { ThreatsTabComponent } from '../components/threats-tab/threats-tab';
import { ZonesTabComponent } from '../components/zones-tab/zones-tab';
import { RequirementsTabComponent } from '../components/requirements-tab/requirements-tab';
import { PatternsTabComponent } from '../components/patterns-tab/patterns-tab';
import { TemplatesDialogComponent } from '../components/templates-dialog/templates-dialog';
import { ImportDialogComponent } from '../components/import-dialog/import-dialog';
import { AttackSurfaceTabComponent } from '../components/attack-surface-tab/attack-surface-tab';
import { AttackTreesTabComponent } from '../components/attack-trees-tab/attack-trees-tab';
import { ManagementTabComponent } from '../components/management-tab/management-tab';
import { TasksTabComponent } from '../components/tasks-tab/tasks-tab';
import { UseCasesTabComponent } from '../components/use-cases-tab/use-cases-tab';
import { UseCasesStore } from '../state/use-cases.store';
import { RequirementsStore } from '../state/requirements.store';
import { StrideWalkTabComponent } from '../components/stride-walk-tab/stride-walk-tab';
import { StrideTabComponent } from '../components/stride-tab/stride-tab';
import { ThreatModelStore } from '../state/threat-model.store';
import { ThreatModelMethod } from '../../../core/api/threat-model-api';
import { StatusPillComponent } from '../../../shared/components/status-pill/status-pill';
import { PhaseNavComponent, toPhases, type DotState } from '../../../shared/components';
import { isTab, LEGACY_TABS, phasesFor, TabSlug, TABS, tabState } from '../state/threat-model-view';
import { AiTranscript } from '../state/ai-transcript';
import { WorkspaceNav } from '../state/workspace-nav';

/**
 * The Threat Modeling workspace of one project (06-ui.md): a project
 * dropdown, the tabs, and the active tab. The project and tab are in the URL.
 */
@Component({
  selector: 'tm-workspace-page',
  imports: [
    StrideTabComponent, StrideWalkTabComponent, RequirementsTabComponent, UseCasesTabComponent, PatternsTabComponent, TasksTabComponent, ManagementTabComponent, AttackTreesTabComponent, AttackSurfaceTabComponent,
    MatButtonModule, MatButtonToggleModule, NgTemplateOutlet, MatFormFieldModule, MatIconModule, MatInputModule, MatMenuModule, MatProgressSpinnerModule, MatSelectModule,
    AiButtonComponent, EmptyStateComponent, MessageBarComponent, PageHeaderComponent, PhaseNavComponent, StatusPillComponent,
    OverviewTabComponent, DescriptionTabComponent, ThreatDiagramComponent, ComponentsTabComponent, FlowsTabComponent,
    ZonesTabComponent, AssetsTabComponent, ThreatsTabComponent, RisksTabComponent,
    ControlsTabComponent, SecurityTestsTabComponent, BaselinesTabComponent, ReportTabComponent, ChatWindowComponent, AiChatComponent,
  ],
  providers: [ThreatModelStore, WorkspaceNav, AiTranscript],
  templateUrl: './workspace-page.html',
  styleUrl: './workspace-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WorkspacePageComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly explorer = inject(ExplorerStore);
  private readonly nav = inject(WorkspaceNav);
  readonly store = inject(ThreatModelStore);
  readonly tracker = inject(TrackerStore);
  private readonly dialog = inject(MatDialog);
  private readonly vcr = inject(ViewContainerRef);
  readonly v = fv;

  readonly tabs = TABS;
  readonly projects = this.explorer.projects;
  private readonly params = toSignal(this.route.paramMap, { requireSync: true });
  readonly query = toSignal(this.route.queryParamMap, { requireSync: true });

  readonly projectId = computed(() => this.params().get('projectId'));
  readonly tab = computed<TabSlug>(() => {
    const t = this.params().get('tab');
    if (t && LEGACY_TABS[t]) return LEGACY_TABS[t].tab;
    return isTab(t) ? t : 'overview';
  });
  readonly newName = signal('');

  openTracker(): void {
    // The container gives the dialog this page's stores (ThreatModelStore is provided here).
    this.dialog.open(TrackerDialogComponent, { width: '40rem', autoFocus: 'first-tabbable', viewContainerRef: this.vcr });
  }

  openTemplates(): void {
    this.dialog.open(TemplatesDialogComponent, { width: '40rem', autoFocus: 'first-tabbable', viewContainerRef: this.vcr });
  }

  openImport(): void {
    this.dialog.open(ImportDialogComponent, { width: '40rem', autoFocus: 'first-tabbable', viewContainerRef: this.vcr });
  }

  /** Whether the AI assistant window is open; its button is in the page header. */
  readonly aiOpen = signal(false);
  /** Tab → how far it is; absent for the report and while the threat model is not read. */
  readonly states = computed<Record<string, DotState>>(() => {
    const model = this.store.model();
    if (!model) return {};
    const facts = {
      components: this.store.components(), flows: this.store.flows(), zones: this.store.zones(),
      assets: this.store.assets(), threats: this.store.threats(), controls: this.store.controls(),
      tests: this.store.tests(), baselines: this.store.baselines(), stride: this.store.strideMatrix(),
      walk: this.walkFacts(),
      requirements: this.reqFacts(),
      useCases: this.useCases.items().length,
      tasks: this.store.tasks() ? { open: this.store.tasks()!.open, total: this.store.tasks()!.tasks.length } : null,
      patternControls: this.store.patternControls().length,
      warnings: this.store.summary()?.warningCount ?? null,
      description: [model.scope, model.objectives, model.assumptions, model.exclusions],
    };
    const out: Record<string, DotState> = {};
    for (const t of TABS) {
      const s = tabState(t.slug, facts);
      if (s) out[t.slug] = s;
    }
    return out;
  });
  private readonly reqs = inject(RequirementsStore);
  private readonly useCases = inject(UseCasesStore);
  private reqFacts() {
    return this.reqs.loaded() ? { covered: this.reqs.covered(), total: this.reqs.rows().length } : null;
  }
  private walkFacts() {
    const w = this.store.strideWalk();
    return w ? { reviewed: w.reviewed, flows: w.flows.length } : null;
  }
  readonly phases = computed(() => {
    const id = this.projectId();
    return id ? toPhases(phasesFor(this.store.model()?.method), key => ['/threat-modeling', id, key], this.states()) : [];
  });
  /** The method a new threat model is created with. */
  readonly newMethod = signal<ThreatModelMethod>('tra');
  /** The navigation entry of the open page. */
  /** The STRIDE page has two views of the same work; the old walkthrough address opens the second. */
  readonly strideView = linkedSignal<'matrix' | 'walkthrough'>(() => this.query().get('view') === 'walkthrough' ? 'walkthrough' : 'matrix');
  readonly tabLabel = computed(() => TABS.find(t => t.slug === this.tab())?.label ?? '');

  constructor() {
    // No project in the URL: open the first one once the projects are known.
    effect(() => {
      const first = this.projects()[0];
      if (!this.projectId() && first) {
        untracked(() => void this.router.navigate(['/threat-modeling', first.id, 'overview'], { replaceUrl: true }));
      }
    });
    // An old address (…/description, …/stride-walkthrough) opens the page that now holds it.
    effect(() => {
      const legacy = LEGACY_TABS[this.params().get('tab') ?? ''];
      const id = this.projectId();
      if (!legacy || !id) return;
      untracked(() => void this.router.navigate(['/threat-modeling', id, legacy.tab], {
        replaceUrl: true, queryParams: legacy.view ? { view: legacy.view } : {},
      }));
    });
    effect(() => {
      const id = this.projectId();
      this.nav.projectId = id;
      if (id) untracked(() => { void this.store.load(id); void this.tracker.load(id); });
    });
  }

  async create(): Promise<void> {
    const project = this.projects().find(p => p.id === this.projectId());
    await this.store.create(this.newName().trim() || `${project?.name ?? 'Project'} threat model`, this.newMethod());
  }
}
