/**
 * Signals-based store for the model editor canvas.
 * Provided at model-editor-page level so each editor gets its own instance.
 *
 * The types and pure helpers live next to it (`editor-types`, `test-case`,
 * `coverage`) and are re-exported here, so existing imports keep working.
 */
import { computed, Injectable, signal } from '@angular/core';
import { fitNodeSize, labelLineH, resetTextMeasure, singleLine, wrapText } from './node-fit';
import type { StaleReason, StaleTest } from '../../../core/api/org-api';
import type { Variable } from '../../../core/api/api.types';
import {
  ANNOTATION_MAX_TEXT, ANNOTATION_MIN_W, ANNOTATION_SIZE, AlignMode, Anchor, AnnotationKind, BottomTab,
  CanvasAnnotation, CanvasEdge, CanvasGroup, CanvasNode, GROUP_COLORS, GROUP_MIN_H, GROUP_MIN_W,
  ModelStatus, NODE_H, NODE_W, NOTE_PAD, NodeShape, ResizeHandle, SHAPE_FOR_KIND, SIZE_FOR_SHAPE,
  STYLE_KEYS_FOR, SearchHit, SelType, StateKind, StyleKey, StyleValue, TEXT_METRIC_KEYS,
  ValidationIssue, anchorPoint, nearestAnchor, withStyle,
} from './editor-types';
import {
  StateTest, TEST_CATEGORIES, TestCategory, PathHighlight, testRefPrefix, testToGherkin,
} from './test-case';
import { TransitionCoverage } from './coverage';
import { createSelection } from './editor-selection';
import { createHistory } from './editor-history';
import { createCoverageOverlay, createTestStatus } from './coverage-overlay';
import { validateModel } from './editor-validation';
import { alignPlacer, layeredPositions } from './editor-layout';
import { idsInRect, membersOf, resizeRect, wrapRect } from './group-geometry';
import { pathHighlightOf, searchElements } from './editor-search';

export * from './editor-types';
export * from './test-case';
export * from './coverage';

@Injectable()
export class ModelEditorStore {
  // ── Model meta ────────────────────────────────────────────────────────────
  readonly name           = signal('Untitled Model');
  readonly description    = signal('');
  readonly scenarioDesc   = signal('');
  readonly modelStatus    = signal<ModelStatus>('draft');
  readonly dirty          = signal(false);
  /**
   * The model's variables, as stored. The editor cannot edit them yet, but must
   * send them back on every save: a save replaces the whole model.
   */
  readonly variables      = signal<Variable[]>([]);

  // ── Graph ─────────────────────────────────────────────────────────────────
  readonly nodes  = signal<CanvasNode[]>([]);
  readonly edges  = signal<CanvasEdge[]>([]);
  readonly groups = signal<CanvasGroup[]>([]);
  /** Notes and text boxes: layout only, never part of the model. */
  readonly annotations = signal<CanvasAnnotation[]>([]);

  // ── Validation navigation ─────────────────────────────────────────────────
  /** Which tab of the bottom panel is showing; shared so other parts can open one. */
  readonly bottomTab = signal<BottomTab>('scenario');
  /** Whether the bottom panel is hidden down to its tab strip. */
  readonly bottomCollapsed = signal(false);
  /** Asks the canvas to bring an element into view; `n` makes repeats distinct. */
  readonly revealRequest = signal<{ id: string; n: number } | null>(null);

  /** Show the Validation tab, un-collapsing the panel if need be. */
  showValidation(): void {
    this.bottomTab.set('validation');
    this.bottomCollapsed.set(false);
  }

  /** Select the state or transition an issue is about and reveal it. */
  // ── Test path highlight ───────────────────────────────────────────────────
  readonly highlight = signal<PathHighlight | null>(null);

  /**
   * Highlights where test `testId` goes: its assigned states and transitions
   * with their step numbers. A test the database has not seen yet only has
   * the state it sits on. Brings the first step into view.
   */
  showPath(testId: string): boolean {
    const host = this.nodes().find(n => (n.tests ?? []).some(t => t.id === testId));
    const test = host?.tests.find(t => t.id === testId);
    if (!host || !test) return false;
    const { highlight, firstId } = pathHighlightOf(host, test);
    this.highlight.set(highlight);
    this.revealRequest.update(r => ({ id: firstId, n: (r?.n ?? 0) + 1 }));
    return true;
  }

  clearHighlight(): void { this.highlight.set(null); }

  /** Step numbers of an element in the highlighted path, or null when it is not on it. */
  pathSteps(id: string): number[] | null {
    return this.highlight()?.steps.get(id) ?? null;
  }

  revealIssue(issue: ValidationIssue): void {
    const id = issue.elementId;
    if (!id) return;
    const type: SelType | null = this.nodeById(id) ? 'node' : this.edgeById(id) ? 'edge' : null;
    if (!type) return;
    this.select(id, type);
    this.revealRequest.update(r => ({ id, n: (r?.n ?? 0) + 1 }));
  }

  // ── Selection (see editor-selection.ts) ───────────────────────────────────
  private readonly sel = createSelection({
    nodes: this.nodes, edges: this.edges, groups: this.groups, annotations: this.annotations,
  });
  readonly selection = this.sel.selection;
  /** The single selection, or null when zero or several are selected. */
  readonly selected = this.sel.selected;
  readonly selectionCount = this.sel.selectionCount;
  readonly hasMultiSelection = this.sel.hasMultiSelection;
  readonly selectedNodes = this.sel.selectedNodes;
  readonly selectedAnnotations = this.sel.selectedAnnotations;
  readonly selectedAnnotation = this.sel.selectedAnnotation;
  readonly selectedGroup = this.sel.selectedGroup;
  readonly selectedNode = this.sel.selectedNode;
  readonly selectedEdge = this.sel.selectedEdge;
  isSelectedId(id: string): boolean { return this.sel.isSelectedId(id); }
  select(id: string, type: SelType): void { this.sel.select(id, type); }
  deselect(): void { this.sel.deselect(); }
  /** Replace the selection with these states (used by the marquee). */
  selectNodes(ids: string[]): void { this.sel.selectNodes(ids); }
  /** Replace the selection with these states and annotations. */
  selectItems(nodeIds: string[], annotationIds: string[]): void { this.sel.selectItems(nodeIds, annotationIds); }
  /** Ctrl/Cmd-click: add or remove one element. */
  toggleSelect(id: string, type: SelType): void { this.sel.toggleSelect(id, type); }
  selectAll(): void { this.sel.selectAll(); }

  /** Monotonic test-id counter; never rolled back, so ids are never reused. */
  private readonly testSeq = signal(1);

  // ── History (see editor-history.ts) ───────────────────────────────────────
  private readonly history = createHistory(
    { nodes: this.nodes, edges: this.edges, groups: this.groups, annotations: this.annotations }, this.dirty);
  readonly canUndo = this.history.canUndo;
  readonly canRedo = this.history.canRedo;

  // ── Stale generated tests and imported results (see coverage-overlay.ts) ──
  private readonly testStatus = createTestStatus(this.nodes);
  /** Test case id -> reasons, from `GET /models/{id}/stale-tests` of the saved model. */
  readonly staleTests = this.testStatus.staleTests;
  readonly hasResults = this.testStatus.hasResults;
  /** Stale tests in the model, as far as the editor still holds them. */
  readonly staleCount = this.testStatus.staleCount;
  setStaleTests(list: StaleTest[]): void { this.testStatus.setStaleTests(list); }
  staleReasons(testId: string): StaleReason[] { return this.testStatus.staleReasons(testId); }
  /** Stale tests on one state, for its chips. */
  staleCountOn(node: CanvasNode): number { return this.testStatus.staleCountOn(node); }
  /** Tests on one state whose latest result failed or errored, for its chips. */
  failingCountOn(node: CanvasNode): number { return this.testStatus.failingCountOn(node); }

  // ── Validation (see editor-validation.ts) ─────────────────────────────────
  readonly issues = computed<ValidationIssue[]>(() => validateModel(this.nodes(), this.edges(), this.staleTests()));

  readonly errorCount   = computed(() => this.issues().filter(i => i.severity === 'error').length);
  readonly warningCount = computed(() => this.issues().filter(i => i.severity === 'warning').length);

  // ── Helpers ────────────────────────────────────────────────────────────────
  nodeById(id: string): CanvasNode | undefined { return this.nodes().find(n => n.id === id); }
  edgeById(id: string): CanvasEdge | undefined { return this.edges().find(e => e.id === id); }

  // ── History helpers ────────────────────────────────────────────────────────
  private pushUndo(): void { this.history.push(); }
  undo(): void { this.history.undo(); }
  redo(): void { this.history.redo(); }

  // ── Meta mutations ─────────────────────────────────────────────────────────
  /** Replaces the variables and their partitions (ADR 0026); sent with the next save. */
  setVariables(v: Variable[]): void { this.variables.set(v); this.dirty.set(true); }
  setName(v: string):          void { this.name.set(v);         this.dirty.set(true); }
  setDescription(v: string):   void { this.description.set(v);  this.dirty.set(true); }
  setScenarioDesc(v: string):  void { this.scenarioDesc.set(v); this.dirty.set(true); }
  setStatus(v: ModelStatus):   void { this.modelStatus.set(v);  this.dirty.set(true); }

  // ── Node mutations ─────────────────────────────────────────────────────────
  addNode(kind: StateKind, x = 200, y = 200, shape?: NodeShape): CanvasNode {
    this.pushUndo();
    const s = shape ?? SHAPE_FOR_KIND[kind];
    const { w, h } = SIZE_FOR_SHAPE[s];
    const node: CanvasNode = {
      id: crypto.randomUUID(),
      label: kind === 'initial' ? 'Start'
           : kind === 'final'   ? 'End'
           : kind === 'decision' ? 'Decision?'
           : 'State',
      kind, x, y, w, h, tests: [], shape: s,
    };
    this.nodes.update(ns => [...ns, node]);
    this.dirty.set(true);
    return node;
  }

  /**
   * Patch a state. Deliberately does NOT push undo: it is called on every
   * keystroke from the label field. Discrete actions (shape, kind, colour,
   * reconnect) call `checkpoint()` first instead.
   */
  updateNode(id: string, changes: Partial<Omit<CanvasNode, 'id'>>): void {
    this.nodes.update(ns => ns.map(n => {
      if (n.id !== id) return n;
      const next = { ...n, ...changes };
      // Switching kind adopts that kind's shape (and its size) unless the
      // caller set a shape explicitly in the same change.
      if (changes.kind && changes.shape === undefined) {
        next.shape = SHAPE_FOR_KIND[changes.kind];
      }
      if (next.shape !== n.shape) {
        const { w, h } = SIZE_FOR_SHAPE[next.shape];
        next.w = w;
        next.h = h;
      }
      // A state is as big as its label needs, around the same centre.
      if (changes.label !== undefined || next.shape !== n.shape) {
        const size = fitNodeSize(next.label, next.shape, SIZE_FOR_SHAPE[next.shape], next.style);
        if (next.shape === n.shape) {
          next.x = n.x + (n.w - size.w) / 2;
          next.y = n.y + (n.h - size.h) / 2;
        }
        next.w = size.w;
        next.h = size.h;
      }
      return next;
    }));
    this.dirty.set(true);
  }

  /** Re-fit every state to its label, e.g. after web fonts load. Not an edit. */
  refitNodes(): void {
    resetTextMeasure();
    this.nodes.update(ns => ns.map(n => this.fitted(n)));
  }

  /** `n` resized to fit its label, keeping its centre. */
  private fitted(n: CanvasNode): CanvasNode {
    const size = fitNodeSize(n.label, n.shape, SIZE_FOR_SHAPE[n.shape], n.style);
    if (size.w === n.w && size.h === n.h) return n;
    return {
      ...n, ...size,
      x: n.x + (n.w - size.w) / 2,
      y: n.y + (n.h - size.h) / 2,
    };
  }

  moveNode(id: string, x: number, y: number): void {
    this.nodes.update(ns => ns.map(n => n.id === id ? { ...n, x, y } : n));
    this.dirty.set(true);
  }

  removeNode(id: string): void {
    this.pushUndo();
    this.nodes.update(ns => ns.filter(n => n.id !== id));
    this.edges.update(es => es.filter(e => e.fromId !== id && e.toId !== id));
    this.sel.drop([id]);
    this.dirty.set(true);
  }

  // ── Edge mutations ─────────────────────────────────────────────────────────
  addEdge(fromId: string, toId: string, fromAnchor?: Anchor, toAnchor?: Anchor): CanvasEdge {
    this.pushUndo();
    // Only edges joining the *same two dots* need bending apart; different
    // dots already separate visually.
    const existing = this.edges().filter(e =>
      (e.fromId === fromId && e.toId === toId
        && e.fromAnchor === fromAnchor && e.toAnchor === toAnchor) ||
      (e.fromId === toId && e.toId === fromId
        && e.fromAnchor === toAnchor && e.toAnchor === fromAnchor),
    );
    const n = existing.length;
    const curve = n === 0 ? 0 : (n % 2 === 0 ? -46 * Math.ceil(n / 2) : 46 * Math.ceil(n / 2));
    const edge: CanvasEdge = {
      id: crypto.randomUUID(),
      fromId, toId,
      label: 'transition',
      curve,
      fromAnchor, toAnchor,
    };
    this.edges.update(es => [...es, edge]);
    this.dirty.set(true);
    return edge;
  }

  updateEdge(id: string, changes: Partial<Omit<CanvasEdge, 'id'>>): void {
    this.edges.update(es => es.map(e => e.id === id ? { ...e, ...changes } : e));
    this.dirty.set(true);
  }

  // ── Transition routing (presentation only) ──────────────────────────────
  // Single-shot operations take their own undo point; drags call
  // `checkpoint()` once on mouse-down and then use the `*Live` variants.

  /** Bends a transition: `curve` is the perpendicular offset of its control point. */
  setEdgeCurve(id: string, curve: number): void { this.pushUndo(); this.setEdgeCurveLive(id, curve); }
  setEdgeCurveLive(id: string, curve: number): void { this.updateEdge(id, { curve }); }

  /** Inserts a waypoint at `index` (0 = right after the source). */
  addWaypoint(id: string, index: number, p: { x: number; y: number }): void {
    const e = this.edgeById(id);
    if (!e) return;
    this.pushUndo();
    const wps = [...(e.waypoints ?? [])];
    wps.splice(Math.max(0, Math.min(index, wps.length)), 0, { x: Math.round(p.x), y: Math.round(p.y) });
    this.updateEdge(id, { waypoints: wps });
  }

  moveWaypointLive(id: string, index: number, p: { x: number; y: number }): void {
    const e = this.edgeById(id);
    if (!e?.waypoints?.[index]) return;
    const wps = e.waypoints.map((w, i) => i === index ? { x: Math.round(p.x), y: Math.round(p.y) } : w);
    this.updateEdge(id, { waypoints: wps });
  }

  removeWaypoint(id: string, index: number): void {
    const e = this.edgeById(id);
    if (!e?.waypoints?.[index]) return;
    this.pushUndo();
    const wps = e.waypoints.filter((_, i) => i !== index);
    this.updateEdge(id, { waypoints: wps.length ? wps : undefined });
  }

  setRouting(id: string, routing: 'curved' | 'orthogonal'): void {
    this.pushUndo();
    this.updateEdge(id, { routing: routing === 'curved' ? undefined : routing });
  }

  /** Removes every bend: no curve, no waypoints. */
  straighten(id: string): void {
    this.pushUndo();
    this.updateEdge(id, { curve: 0, waypoints: undefined });
  }

  setLabelOffsetLive(id: string, dx: number, dy: number): void {
    this.updateEdge(id, { labelOffset: { dx: Math.round(dx), dy: Math.round(dy) } });
  }

  resetLabelOffset(id: string): void {
    this.pushUndo();
    this.updateEdge(id, { labelOffset: undefined });
  }

  removeEdge(id: string): void {
    this.pushUndo();
    this.edges.update(es => es.filter(e => e.id !== id));
    this.sel.drop([id]);
    this.dirty.set(true);
  }

  // ── State test cases ──────────────────────────────────────────────────────
  addTest(nodeId: string, name = 'New test case'): StateTest | null {
    const node = this.nodeById(nodeId);
    if (!node) return null;
    this.pushUndo();
    // Defaults: feature-level, positive case.
    const seq = this.testSeq();
    this.testSeq.set(seq + 1);
    const test: StateTest = {
      id: crypto.randomUUID(),
      seq,
      name,
      category: 'feature',
      polarity: 'positive',
      given: `the system is in the "${node.label}" state`,
      when:  '',
      then:  '',
      implementationUrl: '',
      backlogUrl: '',
    };
    this.nodes.update(ns => ns.map(n =>
      n.id === nodeId ? { ...n, tests: [...n.tests, test] } : n,
    ));
    this.dirty.set(true);
    return test;
  }

  /**
   * Adds a test case that already exists in the database (e.g. a saved
   * simulation), with the next display number. Not an undo step: undoing it
   * would not delete the stored test case.
   */
  adoptTest(nodeId: string, test: StateTest): void {
    const seq = this.testSeq();
    this.testSeq.set(seq + 1);
    this.nodes.update(ns => ns.map(n =>
      n.id === nodeId ? { ...n, tests: [...n.tests, { ...test, seq }] } : n,
    ));
  }

  // ── Simulation marks on the canvas ────────────────────────────────────────
  /** Current state and its enabled / blocked transitions, while simulating. */
  readonly simulation = signal<{ currentId: string; enabled: Set<string>; blocked: Set<string> } | null>(null);

  updateTest(nodeId: string, testId: string, changes: Partial<Omit<StateTest, 'id'>>): void {
    this.nodes.update(ns => ns.map(n =>
      n.id !== nodeId ? n : {
        ...n,
        tests: n.tests.map(t => t.id === testId ? { ...t, ...changes } : t),
      },
    ));
    this.dirty.set(true);
  }

  /** A copy of a test case right after it, with a new id and the next display number. */
  duplicateTest(nodeId: string, testId: string): StateTest | null {
    const node = this.nodeById(nodeId);
    const src = node?.tests.find(t => t.id === testId);
    if (!node || !src) return null;
    this.pushUndo();
    const seq = this.testSeq();
    this.testSeq.set(seq + 1);
    const copy: StateTest = { ...src, id: crypto.randomUUID(), seq, name: `${src.name} (copy)` };
    this.nodes.update(ns => ns.map(n => {
      if (n.id !== nodeId) return n;
      const i = n.tests.findIndex(t => t.id === testId);
      return { ...n, tests: [...n.tests.slice(0, i + 1), copy, ...n.tests.slice(i + 1)] };
    }));
    this.dirty.set(true);
    return copy;
  }

  removeTest(nodeId: string, testId: string): void {
    this.pushUndo();
    this.nodes.update(ns => ns.map(n =>
      n.id !== nodeId ? n : { ...n, tests: n.tests.filter(t => t.id !== testId) },
    ));
    this.dirty.set(true);
  }

  readonly totalTests = computed(() =>
    this.nodes().reduce((sum, n) => sum + n.tests.length, 0));

  /** Per-category counts for a state, for the on-node indicators. */
  testCounts(node: CanvasNode): { category: TestCategory; count: number; negative: number }[] {
    return TEST_CATEGORIES
      .map(category => ({
        category,
        count: node.tests.filter(t => t.category === category).length,
        negative: node.tests.filter(t => t.category === category && t.polarity === 'negative').length,
      }))
      .filter(c => c.count > 0);
  }

  /** Displayed id for a test, e.g. "LoginFlow_3". */
  testRef(test: StateTest): string {
    return `${testRefPrefix(this.name())}_${test.seq}`;
  }

  /** Every test in the model, flattened with its owning state. */
  readonly allTests = computed(() =>
    this.nodes().flatMap(n =>
      n.tests.map(test => ({
        test,
        nodeId: n.id,
        nodeLabel: singleLine(n.label),
        ref: `${testRefPrefix(this.name())}_${test.seq}`,
      })),
    ),
  );

  /** Whole-model Gherkin feature file. */
  toGherkin(): string {
    const scenarios = this.allTests()
      .map(({ test, ref }) => testToGherkin(test, ref))
      .join('\n\n');
    return `Feature: ${this.name()}\n\n${scenarios}\n`;
  }

  /**
   * Drop an in-progress transition on empty canvas: create a state there and
   * connect it, as one undo step.
   */
  addNodeWithEdge(
    fromId: string, x: number, y: number, fromAnchor?: Anchor,
  ): CanvasNode | null {
    const source = this.nodeById(fromId);
    if (!source) return null;
    this.pushUndo();
    const node: CanvasNode = {
      id: crypto.randomUUID(),
      label: 'State',
      kind: 'regular',
      x, y, w: NODE_W, h: NODE_H, tests: [],
      shape: 'rect',
    };
    // Point the new node's nearest dot back at the dot the drag came from.
    const origin = fromAnchor ? anchorPoint(source, fromAnchor)
                              : { x: source.x + source.w / 2, y: source.y + source.h / 2 };
    const edge: CanvasEdge = {
      id: crypto.randomUUID(),
      fromId, toId: node.id,
      label: 'transition',
      curve: 0,
      fromAnchor,
      toAnchor: nearestAnchor(node, origin.x, origin.y),
    };
    this.nodes.update(ns => [...ns, node]);
    this.edges.update(es => [...es, edge]);
    this.dirty.set(true);
    return node;
  }

  // ── Right-panel focus requests ────────────────────────────────────────────
  /**
   * Bumped whenever something asks the right panel to show the selected
   * state's test cases — the canvas chips do, on double-click. The properties
   * panel watches it, scrolls the section into view and flashes it.
   */
  readonly testsFocusTick = signal(0);

  focusTests(): void { this.testsFocusTick.update(v => v + 1); }

  // ── Coverage overlay (see coverage-overlay.ts) ────────────────────────────
  private readonly overlay = createCoverageOverlay(this.nodes, this.dirty);
  /** Editor-local; not part of the model and not saved. */
  readonly coverageView = this.overlay.coverageView;
  /** Saved model's transition coverage; null until fetched (or when it cannot be). */
  readonly transitionCoverage = this.overlay.transitionCoverage;
  readonly showStateGaps = this.overlay.showStateGaps;
  readonly showTransitionGaps = this.overlay.showTransitionGaps;
  /** Live: follows the tests in the editor without a save. */
  readonly stateCoverage = this.overlay.stateCoverage;
  /** True while the transition figures may be behind the canvas. */
  readonly transitionCoverageStale = this.overlay.transitionCoverageStale;
  isUncoveredState(id: string): boolean { return this.overlay.isUncoveredState(id); }
  isUncoveredTransition(id: string): boolean { return this.overlay.isUncoveredTransition(id); }
  setTransitionCoverage(c: TransitionCoverage | null): void { this.overlay.setTransitionCoverage(c); }

  /** Record an undo point before a discrete, one-shot edit. */
  checkpoint(): void { this.pushUndo(); }

  // ── Groups ────────────────────────────────────────────────────────────────
  groupById(id: string): CanvasGroup | undefined {
    return this.groups().find(g => g.id === id);
  }

  /** States whose centre lies inside the group's rectangle. */
  groupMembers(g: CanvasGroup): CanvasNode[] {
    return membersOf(g, this.nodes());
  }

  groupMemberCount(g: CanvasGroup): number { return this.groupMembers(g).length; }

  // ── Search ────────────────────────────────────────────────────────────────
  /**
   * States by name and transitions by event or guard, case-insensitively:
   * states first, each kind in reading order.
   */
  searchElements(query: string): SearchHit[] {
    return searchElements(this.nodes(), this.edges(), query);
  }

  // ── Collapsed groups ──────────────────────────────────────────────────────
  /** Folds a group into one box; its states and inner transitions are hidden. */
  collapseGroup(id: string): void {
    const g = this.groupById(id);
    if (!g || g.collapsed) return;
    this.pushUndo();
    const members = this.groupMembers(g).map(n => n.id);
    this.groups.update(gs => gs.map(x => x.id === id ? { ...x, collapsed: true, members } : x));
    this.sel.drop(members);
    this.dirty.set(true);
  }

  expandGroup(id: string): void {
    const g = this.groupById(id);
    if (!g?.collapsed) return;
    this.pushUndo();
    this.groups.update(gs => gs.map(x => {
      if (x.id !== id) return x;
      const { collapsed: _c, members: _m, ...rest } = x;
      return rest;
    }));
    this.dirty.set(true);
  }

  /** State id -> the collapsed group hiding it. */
  readonly hiddenBy = computed(() => {
    const out = new Map<string, CanvasGroup>();
    for (const g of this.groups()) {
      if (g.collapsed) for (const id of g.members ?? []) out.set(id, g);
    }
    return out;
  });

  /** Expands whatever collapsed group hides `id`, so it can be shown. */
  expandToShow(id: string): void {
    const g = this.hiddenBy().get(id);
    if (g) this.expandGroup(g.id);
  }

  /** Shrink-wrap a group around the states currently inside it. */
  fitGroup(id: string): void {
    const g = this.groupById(id);
    if (!g) return;
    const members = this.groupMembers(g);
    if (members.length === 0) return;
    this.pushUndo();
    this.updateGroup(id, wrapRect(members));
  }

  /** Resize a group, clamped to a minimum and never inverted. */
  resizeGroup(
    id: string, handle: ResizeHandle,
    orig: { x: number; y: number; w: number; h: number },
    dx: number, dy: number,
  ): void {
    this.updateGroup(id, resizeRect(orig, handle, dx, dy, GROUP_MIN_W, GROUP_MIN_H));
  }

  /** Group the current multi-selection. */
  groupSelection(label = 'Group'): CanvasGroup | null {
    const members = this.selectedNodes();
    if (members.length < 2) return null;
    this.pushUndo();

    const used = this.groups().length;
    const group: CanvasGroup = {
      id: crypto.randomUUID(),
      label,
      color: GROUP_COLORS[used % GROUP_COLORS.length],
      opacity: 0.1,
      ...wrapRect(members),
    };
    this.groups.update(gs => [...gs, group]);
    this.selection.set([{ id: group.id, type: 'group' }]);
    this.dirty.set(true);
    return group;
  }

  updateGroup(id: string, changes: Partial<Omit<CanvasGroup, 'id'>>): void {
    this.groups.update(gs => gs.map(g => g.id === id ? { ...g, ...changes } : g));
    this.dirty.set(true);
  }

  /** Remove the grouping; the states themselves are untouched. */
  ungroup(id: string): void {
    this.pushUndo();
    this.groups.update(gs => gs.filter(g => g.id !== id));
    this.sel.drop([id]);
    this.dirty.set(true);
  }

  /** Delete a group and every state inside it. */
  deleteGroupWithNodes(id: string): void {
    const g = this.groupById(id);
    if (!g) return;
    this.pushUndo();
    const ids = new Set(this.groupMembers(g).map(n => n.id));
    this.nodes.update(ns => ns.filter(n => !ids.has(n.id)));
    this.edges.update(es => es.filter(e => !ids.has(e.fromId) && !ids.has(e.toId)));
    this.groups.update(gs => gs.filter(x => x.id !== id));
    this.selection.set([]);
    this.dirty.set(true);
  }

  /** Move the panel and everything inside it. */
  moveGroup(id: string, dx: number, dy: number): void {
    const g = this.groupById(id);
    if (!g) return;
    const ids = new Set(this.groupMembers(g).map(n => n.id));
    this.nodes.update(ns => ns.map(n =>
      ids.has(n.id) ? { ...n, x: n.x + dx, y: n.y + dy } : n,
    ));
    // A transition wholly inside the group is part of its content: its bend
    // points move with it. Others keep theirs, as when a single state moves.
    this.edges.update(es => es.map(e =>
      e.waypoints && ids.has(e.fromId) && ids.has(e.toId)
        ? { ...e, waypoints: e.waypoints.map(w => ({ x: w.x + dx, y: w.y + dy })) }
        : e,
    ));
    this.groups.update(gs => gs.map(x =>
      x.id === id ? { ...x, x: x.x + dx, y: x.y + dy } : x,
    ));
    this.dirty.set(true);
  }

  // ── Annotations (not part of the model) ──────────────────────────────────
  annotationById(id: string): CanvasAnnotation | undefined {
    return this.annotations().find(a => a.id === id);
  }

  /** Places an empty note or text box with its top-left at (x, y). One undo step. */
  addAnnotation(kind: AnnotationKind, x: number, y: number): CanvasAnnotation {
    this.pushUndo();
    const a: CanvasAnnotation = { id: crypto.randomUUID(), kind, x, y, ...ANNOTATION_SIZE[kind], text: '' };
    this.annotations.update(as => [...as, a]);
    this.dirty.set(true);
    return a;
  }

  /**
   * Sets an annotation's text, cut at `ANNOTATION_MAX_TEXT` characters, and
   * grows a note to fit it. Not an undo step (it follows typing); returns
   * whether the text was cut.
   */
  setAnnotationText(id: string, text: string): boolean {
    const cut = text.length > ANNOTATION_MAX_TEXT;
    const next = cut ? text.slice(0, ANNOTATION_MAX_TEXT) : text;
    this.annotations.update(as => as.map(a => a.id === id ? this.fittedAnnotation({ ...a, text: next }) : a));
    this.dirty.set(true);
    return cut;
  }

  /**
   * Ends editing an annotation's text: trailing blank lines go, and an empty
   * annotation is removed.
   */
  commitAnnotationText(id: string, text: string): void {
    const trimmed = text.replace(/(\s*\n)+\s*$/, '');
    if (!trimmed.trim()) { this.removeAnnotation(id); return; }
    this.setAnnotationText(id, trimmed);
  }

  moveAnnotation(id: string, x: number, y: number): void {
    this.annotations.update(as => as.map(a => a.id === id ? { ...a, x, y } : a));
    this.dirty.set(true);
  }

  /** Resizes by a handle; a note never gets shorter than its text. Not an undo step. */
  resizeAnnotation(
    id: string, handle: ResizeHandle, orig: { x: number; y: number; w: number; h: number },
    dx: number, dy: number,
  ): void {
    const { x, y, w, h } = resizeRect(orig, handle, dx, dy, ANNOTATION_MIN_W, 24);
    this.annotations.update(as => as.map(a => a.id === id ? this.fittedAnnotation({ ...a, x, y, w, h }) : a));
    this.dirty.set(true);
  }

  removeAnnotation(id: string): void {
    if (!this.annotationById(id)) return;
    this.pushUndo();
    this.annotations.update(as => as.filter(a => a.id !== id));
    this.sel.drop([id]);
    this.dirty.set(true);
  }

  /** Annotations whose box intersects a marquee rectangle. */
  annotationsInRect(x0: number, y0: number, x1: number, y1: number): string[] {
    return idsInRect(this.annotations(), x0, y0, x1, y1);
  }

  /** Lines of an annotation's text, wrapped to its width. */
  annotationLines(a: CanvasAnnotation): string[] {
    return wrapText(a.text, a.w - 2 * NOTE_PAD, a.style);
  }

  /** `a` grown, never shrunk, so its wrapped text fits its height. */
  private fittedAnnotation(a: CanvasAnnotation): CanvasAnnotation {
    const need = this.annotationLines(a).length * labelLineH(a.style) + 2 * NOTE_PAD;
    return need > a.h ? { ...a, h: Math.ceil(need) } : a;
  }

  // ── Mass operations on the selection ──────────────────────────────────────
  deleteSelection(): void {
    const sel = this.selection();
    if (sel.length === 0) return;
    this.pushUndo();
    const nodeIds = new Set(sel.filter(s => s.type === 'node').map(s => s.id));
    const edgeIds = new Set(sel.filter(s => s.type === 'edge').map(s => s.id));
    const groupIds = new Set(sel.filter(s => s.type === 'group').map(s => s.id));
    const noteIds = new Set(sel.filter(s => s.type === 'annotation').map(s => s.id));

    this.annotations.update(as => as.filter(a => !noteIds.has(a.id)));
    this.nodes.update(ns => ns.filter(n => !nodeIds.has(n.id)));
    this.edges.update(es => es.filter(e =>
      !edgeIds.has(e.id) && !nodeIds.has(e.fromId) && !nodeIds.has(e.toId)));
    this.groups.update(gs => gs.filter(g => !groupIds.has(g.id)));
    this.selection.set([]);
    this.dirty.set(true);
  }

  /** Apply a border colour to every selected state. */
  colorSelection(color: string | null): void {
    this.setStyle(this.selectedNodes().map(n => n.id), 'stroke', color);
  }

  // ── Styling (presentation only) ───────────────────────────────────────────
  /**
   * Sets one style key on every listed element that supports it, as one undo
   * step. `null` (or `false` for a flag) restores the default. Ids that are
   * not a state or transition are ignored.
   */
  setStyle(ids: string[], key: StyleKey, value: StyleValue): void {
    const set = new Set(ids);
    const nodeHit = this.nodes().some(n => set.has(n.id)) && STYLE_KEYS_FOR.node.includes(key);
    const edgeHit = this.edges().some(e => set.has(e.id)) && STYLE_KEYS_FOR.edge.includes(key);
    const noteHit = this.annotations().some(a => set.has(a.id) && STYLE_KEYS_FOR[a.kind].includes(key));
    if (!nodeHit && !edgeHit && !noteHit) return;
    this.pushUndo();
    if (noteHit) {
      this.annotations.update(as => as.map(a =>
        set.has(a.id) && STYLE_KEYS_FOR[a.kind].includes(key)
          ? this.fittedAnnotation({ ...a, style: withStyle(a.style, key, value) })
          : a));
    }
    if (nodeHit) {
      const refit = TEXT_METRIC_KEYS.includes(key);
      this.nodes.update(ns => ns.map(n => {
        if (!set.has(n.id)) return n;
        const next = { ...n, style: withStyle(n.style, key, value) };
        return refit ? this.fitted(next) : next;
      }));
    }
    if (edgeHit) {
      this.edges.update(es => es.map(e =>
        set.has(e.id) ? { ...e, style: withStyle(e.style, key, value) } : e));
    }
    this.dirty.set(true);
  }

  /** Sets one style key on everything selected. */
  styleSelection(key: StyleKey, value: StyleValue): void {
    this.setStyle(this.selection().map(s => s.id), key, value);
  }

  /** Align or distribute the selected states and annotations. */
  alignSelection(mode: AlignMode): void {
    const sel: { id: string; x: number; y: number; w: number; h: number }[] =
      [...this.selectedNodes(), ...this.selectedAnnotations()];
    if (sel.length < 2) return;
    this.pushUndo();
    const place = alignPlacer(sel, mode);
    this.nodes.update(ns => ns.map(place));
    this.annotations.update(as => as.map(place));
    this.dirty.set(true);
  }

  /** States whose bounding box intersects a marquee rectangle. */
  nodesInRect(x0: number, y0: number, x1: number, y1: number): string[] {
    return idsInRect(this.nodes(), x0, y0, x1, y1);
  }

  clearDirty(): void { this.dirty.set(false); }

  /**
   * Tidy the diagram into layers: BFS depth from the initial state fixes the
   * column, and nodes keep their relative vertical order within a column so
   * the result still resembles what the user had. One undo step.
   */
  autoLayout(): void {
    const nodes = this.nodes();
    if (nodes.length === 0) return;
    this.pushUndo();
    const pos = layeredPositions(nodes, this.edges());
    this.nodes.update(ns => ns.map(n => {
      const p = pos.get(n.id);
      return p ? { ...n, x: p.x, y: p.y } : n;
    }));
    this.dirty.set(true);
  }

  // ── Persistence bridge ────────────────────────────────────────────────────
  /** Replace all editor state with a stored model. */
  loadFrom(m: {
    name: string; description: string; scenarioDesc: string; status: ModelStatus;
    nodes: CanvasNode[]; edges: CanvasEdge[]; testSeq: number;
    groups?: CanvasGroup[]; variables?: Variable[]; annotations?: CanvasAnnotation[];
  }): void {
    this.variables.set(m.variables ?? []);
    this.name.set(m.name);
    this.description.set(m.description);
    this.scenarioDesc.set(m.scenarioDesc);
    this.modelStatus.set(m.status);
    // Tolerate models stored before `tests` existed.
    this.nodes.set(m.nodes.map(n => this.fitted({
      ...n,
      tests: n.tests ?? [],
      shape: n.shape ?? SHAPE_FOR_KIND[n.kind] ?? 'rect',
    })));
    this.edges.set(m.edges);
    this.groups.set((m.groups ?? []).map(g => this.migrateGroup(g)));
    this.annotations.set(m.annotations ?? []);
    this.testSeq.set(m.testSeq || this.nextSeqFrom(m.nodes));
    this.history.clear();
    this.selection.set([]);
    this.dirty.set(false);
  }

  /**
   * Groups were originally stored as a member list with derived bounds.
   * Give any such record an explicit rectangle around those members.
   */
  private migrateGroup(g: CanvasGroup & { nodeIds?: string[] }): CanvasGroup {
    if (typeof g.w === 'number' && typeof g.h === 'number') return g;
    const ids = g.nodeIds ?? [];
    const members = this.nodes().filter(n => ids.includes(n.id));
    if (members.length === 0) {
      return { ...g, x: g.x ?? 0, y: g.y ?? 0, w: GROUP_MIN_W, h: GROUP_MIN_H };
    }
    return { ...g, ...wrapRect(members) };
  }

  private nextSeqFrom(nodes: CanvasNode[]): number {
    const max = nodes.flatMap(n => n.tests ?? []).reduce((m, t) => Math.max(m, t.seq ?? 0), 0);
    return max + 1;
  }

  /** Current state as a plain object for storage. */
  toPersisted(id: string) {
    return {
      id,
      name: this.name(),
      description: this.description(),
      scenarioDesc: this.scenarioDesc(),
      status: this.modelStatus(),
      nodes: this.nodes(),
      edges: this.edges(),
      groups: this.groups(),
      annotations: this.annotations(),
      testSeq: this.testSeq(),
      variables: this.variables(),
    };
  }

  /** Empty the editor (used when opening a brand-new model). */
  reset(): void {
    this.simulation.set(null);
    this.highlight.set(null);
    this.variables.set([]);
    this.transitionCoverage.set(null);
    this.staleTests.set({});
    this.nodes.set([]);
    this.edges.set([]);
    this.groups.set([]);
    this.annotations.set([]);
    this.selection.set([]);
    this.description.set('');
    this.scenarioDesc.set('');
    this.modelStatus.set('draft');
    this.testSeq.set(1);
    this.history.clear();
    this.dirty.set(false);
  }
}
