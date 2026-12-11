import {
  ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked, viewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { CommentsComponent } from '../comments/comments';
import { MatIconModule } from '@angular/material/icon';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { ConfirmService } from '../../../../core/ui/confirm';
import { fv } from '../../../../core/ui/form-events';
import { MessageBarComponent } from '../../../../shared/components/message-bar/message-bar';
import { StatusPillComponent } from '../../../../shared/components/status-pill/status-pill';
import {
  Confidence, RiskLevel, StrideCategory, Threat, ThreatPriority, ThreatFlag, ThreatGroupBy, ThreatInput, ThreatStatus,
} from '../../../../core/api/threat-model-api';
import { EditorState, orNull } from '../../state/editor-state';
import { threatInput } from '../../state/inputs';
import { errorMessage, ThreatModelStore } from '../../state/threat-model.store';
import { FLAG_TEXT, label, targetName } from '../../state/threat-model-view';
import { AiBadgeComponent } from '../ai-badge/ai-badge';
import { EditorDrawerComponent } from '../editor-drawer/editor-drawer';
import { ThreatGridComponent } from '../threat-grid/threat-grid';
import { NO_FILTERS, ThreatFilters } from '../threat-grid/threat-grid-source';
import { crossingText } from '../flows-tab/flows-tab';
import { InvalidFieldDirective } from '../../../../shared/components/invalid-field';
import { MultiPickComponent } from '../multi-pick/multi-pick';
import { TicketComponent } from '../ticket/ticket';
import { CoveringTestsComponent } from '../covering-tests/covering-tests';
import { ContextMenuComponent, MenuAction } from '../../../../shared/components/context-menu/context-menu';
import { QuickEdits } from '../../state/quick-edits';
import { SavedViewsComponent } from '../../../../shared/components/saved-views/saved-views';

export const CATEGORIES: StrideCategory[] = [
  'spoofing', 'tampering', 'repudiation', 'information-disclosure', 'denial-of-service',
  'elevation-of-privilege',
];
const STATUSES: ThreatStatus[] = ['candidate', 'open', 'mitigated', 'accepted', 'dismissed'];
const FLAGS = Object.keys(FLAG_TEXT) as ThreatFlag[];
/** Where the filters and the grouping are remembered (the target filter comes from the URL). */
const VIEW_KEY = 'tm.threats-tab.v1';
/** How long typing pauses before the search runs. */
const SEARCH_DELAY_MS = 300;

interface SavedView { filters?: Partial<ThreatFilters>; groupBy?: ThreatGroupBy | null }

function readView(): SavedView {
  try {
    return JSON.parse(localStorage.getItem(VIEW_KEY) ?? '{}') as SavedView;
  } catch {
    return {};
  }
}

type ThreatDraft = ThreatInput & { targetIds: string[] };

/** Threats, manual or suggested by STRIDE rules (FR-068, FR-069). */
@Component({
  selector: 'tm-threats-tab',
  imports: [ContextMenuComponent, CommentsComponent, SavedViewsComponent,
    AiBadgeComponent, MatButtonModule, MatIconModule, MatFormFieldModule, MatInputModule, MatSelectModule, MessageBarComponent, StatusPillComponent, InvalidFieldDirective,
    ThreatGridComponent, EditorDrawerComponent, MultiPickComponent,
    CoveringTestsComponent, TicketComponent,
  ],
  templateUrl: './threats-tab.html',
  styleUrls: ['../tm-shared.scss', './threats-tab.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ThreatsTabComponent {
  readonly v = fv;
  readonly store = inject(ThreatModelStore);
  private readonly confirm = inject(ConfirmService);
  readonly selectId = input<string | null>(null);
  /** Shows only threats on this component or flow (from the diagram). */
  readonly targetId = input<string | null>(null);
  private readonly modelRead = computed(() => !!this.store.model());
  /** A STRIDE category (`?add=`): opens the editor for a new threat of it, from a cell of the STRIDE matrix. */
  readonly addCategory = input<string | null>(null);
  readonly categories = CATEGORIES;
  readonly statuses = STATUSES;
  readonly levels: RiskLevel[] = ['low', 'moderate', 'high', 'critical'];
  readonly label = label;
  readonly flagText = FLAG_TEXT;
  readonly confidences: Confidence[] = ['low', 'medium', 'high'];
  readonly crossingText = crossingText;

  readonly flags = FLAGS;
  readonly groupings: { by: ThreatGroupBy; label: string }[] = [
    { by: 'status', label: 'Status' }, { by: 'category', label: 'Category' },
    { by: 'currentLevel', label: 'Current risk level' }, { by: 'origin', label: 'Origin' },
    { by: 'treatment', label: 'Treatment' }, { by: 'priority', label: 'Priority' }, { by: 'owner', label: 'Owner' },
  ];

  private readonly view = readView();
  readonly qDraft = signal(this.view.filters?.q ?? '');
  readonly q = signal(this.qDraft());
  readonly status = signal<string[]>(this.view.filters?.status ?? []);
  readonly category = signal<string[]>(this.view.filters?.category ?? []);
  readonly origin = signal<string[]>(this.view.filters?.origin ?? []);
  readonly level = signal<string[]>(this.view.filters?.level ?? []);
  readonly target = signal<string[]>([]);
  readonly flag = signal<string[]>(this.view.filters?.flag ?? []);
  readonly priority = signal<string[]>(this.view.filters?.priority ?? []);
  /** Category, origin, risk level, target, flag and priority sit behind the Filters button; open while one is active. */
  readonly extraCount = computed(() => [this.category(), this.origin(), this.level(), this.target(), this.flag(), this.priority()]
    .filter(a => a.length > 0).length);
  readonly moreOpen = signal(this.extraCount() > 0);
  readonly priorities: ThreatPriority[] = ['high', 'medium', 'low'];
  /** A STRIDE review sets a priority by hand and shows no ratings (ADR 0050). */
  readonly stride = computed(() => this.store.model()?.method === 'stride');
  readonly groupBy = signal<ThreatGroupBy | null>(this.view.groupBy ?? null);
  readonly checked = signal<string[]>([]);
  readonly total = signal<number | null>(null);
  readonly loadFailed = signal(false);
  readonly message = signal<string | null>(null);
  private readonly grid = viewChild(ThreatGridComponent);
  private readonly menu = viewChild(ContextMenuComponent);
  private readonly quick = new QuickEdits();

  /** The context menu of a threat row: open, confirm or dismiss, priority, copy the id, delete. */
  rowMenu(t: Threat, event: MouseEvent): void {
    // A right click on a ticked row, with more than one row ticked, acts on all of them (#145).
    if (this.checked().length > 1 && this.checked().includes(t.id)) { this.selectionMenu(event); return; }
    this.menuHeading.set('');
    const actions: MenuAction[] = [{ label: 'Edit', icon: 'edit', hint: 'Enter', run: () => this.edit(t) }];
    if (t.status === 'candidate') {
      actions.push({ label: 'Confirm as open', icon: 'check_circle', divider: true,
        run: () => this.quick.run(`${t.displayId} confirmed.`, () => this.store.bulkThreatStatus([t.id], 'open')) });
    }
    if (t.status === 'candidate' || t.status === 'open') {
      actions.push({ label: 'Dismiss…', icon: 'block', divider: t.status !== 'candidate',
        run: async () => {
          const reason = await this.confirm.reason(`Dismiss ${t.displayId}`,
            'Say why this threat does not apply. The reason is kept with it.', 'Dismiss', 'Reason for dismissing');
          if (reason) await this.quick.run(`${t.displayId} dismissed.`, () => this.store.bulkThreatStatus([t.id], 'dismissed', reason));
        } });
    }
    const priority = this.quick.choice('Priority', 'low_priority', ['high', 'medium', 'low', null] as const, t.priority ?? null,
      v => this.store.save('threats', { ...threatInput(t), priority: v }, t));
    priority.divider = true;
    actions.push(priority, this.quick.duplicateAs('threats', { ...threatInput(t), title: `${t.title} (copy)` }, `a copy of ${t.displayId}`),
      this.quick.copyId(t.displayId),
      this.quick.remove('threats', t.id, t.displayId, `Delete threat ${t.displayId}?`));
    this.menu()?.open(event, actions);
  }
  private searchTimer: ReturnType<typeof setTimeout> | undefined;

  readonly filters = computed<ThreatFilters>(() => ({
    q: this.q(), status: this.status(), category: this.category(), origin: this.origin(),
    level: this.level(), target: this.target(), flag: this.flag(), priority: this.priority(),
  }));
  readonly filtered = computed(() => {
    const f = this.filters();
    return !!f.q.trim() || (Object.keys(NO_FILTERS) as (keyof ThreatFilters)[])
      .some(k => k !== 'q' && (f[k] as string[]).length > 0);
  });
  readonly countText = computed(() => {
    const n = this.total();
    if (n === null) return this.loadFailed() ? 'Threats not loaded' : 'Loading threats…';
    const all = this.store.threats().length;
    if (this.filtered() && all !== n) return `${n.toLocaleString()} of ${all.toLocaleString()} threats`;
    return `${n.toLocaleString()} ${n === 1 ? 'threat' : 'threats'}`;
  });

  readonly targetOptions = computed(() => [
    ...this.store.components().map(c => ({ id: c.id, label: c.name })),
    ...this.store.flows().map(f => ({ id: f.id, label: this.tname('flow', f.id) })),
  ]);
  readonly assetOptions = computed(() => this.store.assets().map(a => ({ id: a.id, label: a.name })));
  readonly controlOptions = computed(() =>
    this.store.controls().map(c => ({ id: c.id, label: `${c.displayId} ${c.name}` })));

  /** The names of a threat's targets, for the table; a new function when the names change. */
  readonly targetText = computed(() => {
    const components = this.store.components();
    const flows = this.store.flows();
    // Every threat has a target, so no names yet means they are still loading.
    if (!components.length && !flows.length) return (): string => 'Loading…';
    return (t: Threat): string => t.targets.map(x => targetName(x, components, flows)).join(', ');
  });

  private tname(kind: 'component' | 'flow', id: string): string {
    return targetName({ kind, id }, this.store.components(), this.store.flows());
  }

  readonly editor = new EditorState<Threat, ThreatDraft>(
    (d, item) => {
      const { targetIds, ...input } = d;
      const flowIds = new Set(this.store.flows().map(f => f.id));
      return this.store.save('threats', {
        ...input,
        targets: targetIds.map(id => ({ kind: flowIds.has(id) ? 'flow' : 'component', id })),
        scenario: orNull(input.scenario), attackerObjective: orNull(input.attackerObjective),
        preconditions: orNull(input.preconditions), consequences: orNull(input.consequences),
        dismissReason: orNull(input.dismissReason),
        threatSource: orNull(input.threatSource ?? ''), detection: orNull(input.detection ?? ''),
        existingMitigations: orNull(input.existingMitigations ?? ''),
      }, item ?? undefined);
    },
    t => this.store.remove('threats', t.id),
  );

  constructor() {
    effect(() => {
      const t = this.store.threats().find(x => x.id === this.selectId());
      if (t) untracked(() => this.edit(t));
    });
    effect(() => {
      const c = this.addCategory();
      if (c && this.modelRead()) untracked(() => this.add(c as StrideCategory));
    });
    effect(() => {
      const id = this.targetId();
      untracked(() => this.target.set(id ? [id] : []));
    });
    effect(() => {
      const { target: _target, ...filters } = this.filters();
      const view: SavedView = { filters, groupBy: this.groupBy() };
      try {
        localStorage.setItem(VIEW_KEY, JSON.stringify(view));
      } catch {
        // Storage full or blocked: the filters just are not remembered.
      }
    });
  }

  /** Runs the search after a short pause in typing, or at once (`now`, e.g. clearing it). */
  search(text: string, now = false): void {
    this.qDraft.set(text);
    clearTimeout(this.searchTimer);
    if (now) this.q.set(text);
    else this.searchTimer = setTimeout(() => this.q.set(text), SEARCH_DELAY_MS);
  }

  retry(): void {
    this.loadFailed.set(false);
    this.grid()?.retry();
  }

  /** What a saved view holds (ADR 0075): the filters and the grouping, not the target (it comes from the diagram). */
  readonly viewState = computed<Record<string, unknown>>(() => {
    const { target: _target, ...filters } = this.filters();
    return { ...filters, groupBy: this.groupBy() };
  });

  /** Sets the filters and the grouping from a saved view; values this page does not know are ignored. */
  applyView(state: Record<string, unknown>): void {
    const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
    this.search(typeof state['q'] === 'string' ? state['q'] : '', true);
    this.status.set(list(state['status']).filter(s => (STATUSES as string[]).includes(s)));
    this.category.set(list(state['category']));
    this.origin.set(list(state['origin']));
    this.level.set(list(state['level']));
    this.flag.set(list(state['flag']));
    this.priority.set(list(state['priority']));
    const by = state['groupBy'];
    this.groupBy.set(this.groupings.some(g => g.by === by) ? (by as ThreatGroupBy) : null);
    if (this.extraCount() > 0) this.moreOpen.set(true);
  }

  clearFilters(): void {
    this.search('', true);
    for (const f of [this.status, this.category, this.origin, this.level, this.target, this.flag, this.priority]) f.set([]);
  }

  /** The other threats a threat can be a step towards. */
  goalOptions(self: string | undefined): { id: string; label: string }[] {
    return this.store.threats().filter(t => t.id !== self).map(t => ({ id: t.id, label: `${t.displayId} ${t.title}` }));
  }

  add(category: StrideCategory = 'spoofing'): void {
    this.editor.open(null, {
      title: '', category, scenario: '', attackerObjective: '', preconditions: '',
      consequences: '', targets: [], targetIds: [...this.target()], assetIds: [],
      controlIds: [], status: 'open', dismissReason: '', inherent: null, current: null,
      threatSource: '', detection: '', existingMitigations: '', confidence: null,
      treatment: 'undecided', priority: null, parentId: null, childOperator: 'or',
    });
  }

  edit(t: Threat): void {
    this.editor.open(t, { ...threatInput(t), targetIds: t.targets.map(x => x.id) });
  }

  async suggest(): Promise<void> {
    this.message.set(null);
    try {
      const r = await this.store.suggestThreats();
      this.message.set(r.created.length
        ? `${r.created.length} candidate threat(s) suggested. Review and confirm or dismiss them.`
        : `No new candidates: every rule match already has a threat${r.skipped ? ` (${r.skipped} skipped)` : ''}.`);
      if (r.created.length) this.status.set(['candidate']);
    } catch (e) {
      this.message.set(errorMessage(e));
    }
  }

  /** The heading of the open context menu: the count when it acts on a selection. */
  readonly menuHeading = signal('');

  /** The menu of the ticked rows: the same quick edits, applied to all of them. */
  private selectionMenu(event: MouseEvent): void {
    const n = this.checked().length;
    this.menuHeading.set(`${n} threats selected`);
    const priority = this.quick.choice('Priority', 'low_priority', ['high', 'medium', 'low', null] as const, undefined as never,
      v => this.bulkPriority(v));
    this.menu()?.open(event, [
      { label: 'Confirm as open', icon: 'check_circle', run: () => this.bulk('open') },
      { label: 'Dismiss…', icon: 'block', run: () => this.bulk('dismissed') },
      priority,
    ]);
  }

  /** Sets the priority of every ticked threat; says how many changed and which failed. */
  async bulkPriority(priority: 'high' | 'medium' | 'low' | null): Promise<void> {
    const threats = this.store.threats().filter(t => this.checked().includes(t.id));
    const failed: string[] = [];
    for (const t of threats) {
      try { await this.store.save('threats', { ...threatInput(t), priority }, t); } catch { failed.push(t.displayId); }
    }
    const done = threats.length - failed.length;
    this.message.set(failed.length
      ? `${done} of ${threats.length} threats changed. Not changed: ${failed.join(', ')}. Reload and try again.`
      : `Priority of ${done} ${done === 1 ? 'threat' : 'threats'} set.`);
    if (!failed.length) { this.grid()?.clearChecked(); this.checked.set([]); }
  }

  async bulk(status: 'open' | 'dismissed'): Promise<void> {
    const ids = this.checked();
    if (!ids.length) return;
    let reason: string | undefined;
    if (status === 'dismissed') {
      const n = ids.length;
      reason = await this.confirm.reason(
        `Dismiss ${n} threat${n === 1 ? '' : 's'}`,
        n === 1 ? 'Say why this threat does not apply. The reason is kept with it.'
          : 'Say why these threats do not apply. The reason is kept with each threat.',
        'Dismiss', 'Reason for dismissing',
      ) ?? undefined;
      if (!reason) return;
    }
    try {
      await this.store.bulkThreatStatus(ids, status, reason);
      this.grid()?.clearChecked();
      this.checked.set([]);
      this.message.set(`${ids.length} ${ids.length === 1 ? 'threat' : 'threats'} ${status === 'open' ? 'confirmed' : 'dismissed'}.`);
    } catch (e) {
      this.message.set(errorMessage(e));
    }
  }

  /** "Add as control": a planned control linked to the threat. */
  async addControl(t: Threat, name: string): Promise<void> {
    try {
      await this.store.save('controls', {
        name, type: 'preventive', category: 'application-network', status: 'planned',
        componentIds: t.targets.filter(x => x.kind === 'component').map(x => x.id), threatIds: [t.id],
      });
      const fresh = this.store.threats().find(x => x.id === t.id);
      if (fresh) this.edit(fresh);
    } catch (e) {
      this.editor.error.set(errorMessage(e));
    }
  }

  hasControlNamed(t: Threat, name: string): boolean {
    return this.store.controls().some(c => c.name === name && c.threatIds.includes(t.id));
  }
}
