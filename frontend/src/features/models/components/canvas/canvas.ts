import {
  ChangeDetectionStrategy, ChangeDetectorRef, computed, afterNextRender, DestroyRef,
  Component, ElementRef, HostListener,
  effect, inject, input, output, signal, untracked, viewChild,
} from '@angular/core';
import {
  CanvasEdge, CanvasNode, ModelEditorStore, NODE_H, NODE_W, StateKind,
  NodeShape, SIZE_FOR_SHAPE, SHAPE_FOR_KIND, Anchor,
  AlignMode, collapsedNode, SearchHit, AnnotationKind, ANNOTATION_SIZE,
} from '../../state/model-editor.store';
import { EdgeGeometry, edgeGeometry, loopIndices } from '../../state/edge-geometry';
import { CanvasAnnotationsComponent } from '../canvas-annotations/canvas-annotations';
import { CanvasEdgesComponent } from '../canvas-edges/canvas-edges';
import { CanvasSearchComponent } from '../canvas-search/canvas-search';
import { CanvasMinimapComponent } from '../canvas-minimap/canvas-minimap';
import { CanvasHelpComponent } from '../canvas-help/canvas-help';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog, MatDialogRef } from '@angular/material/dialog';
import { CanvasContextMenuComponent } from './canvas-context-menu';
import { CanvasGroupsComponent } from './canvas-groups-layer';
import { CanvasNodesComponent } from './canvas-nodes';
import { CanvasQuickbarComponent } from './canvas-quickbar';
import { CanvasSelectionBarComponent } from './canvas-selection-bar';
import { CanvasToolbarComponent } from './canvas-toolbar';
import { CanvasPointer } from './canvas-pointer';
import { runMenuAction } from './canvas-menu-actions';
import { ACTION_ANNOUNCEMENT, CanvasTool, ContextMenu } from './canvas-types';
import { CanvasViewport } from './canvas-viewport';
import { readJson, writeJson } from '../../../../core/persistence/local-store';
import { Box } from '../../state/viewport';
import { GRID, HELP_ROWS, readingOrder, ShortcutId, SHORTCUTS } from '../../state/shortcuts';

// Re-exported: the palette, the tool type and the menu type used to live here.
export { ANNOTATION_TOOLS, PALETTE } from './canvas-types';
export type { CanvasTool, ContextMenu } from './canvas-types';

/** Shortcuts that change the model, off in present mode. */
const EDIT_SHORTCUTS = new Set<ShortcutId>([
  'undo', 'redo', 'group', 'delete', 'rename', 'move-left', 'move-right', 'move-up', 'move-down',
  'context-menu',
]);

@Component({
  selector: 'tm-canvas',
  imports: [
    CanvasEdgesComponent, CanvasAnnotationsComponent, CanvasSearchComponent, CanvasMinimapComponent,
    CanvasContextMenuComponent, CanvasGroupsComponent, CanvasNodesComponent,
    CanvasQuickbarComponent, CanvasSelectionBarComponent, CanvasToolbarComponent, MatButtonModule,
  ],
  templateUrl: './canvas.html',
  styleUrls: ['./canvas.scss', './canvas-chrome.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.readonly]': 'readonly()' },
})
export class CanvasComponent {
  readonly store = inject(ModelEditorStore);
  private readonly cdr = inject(ChangeDetectorRef);
  private readonly dialog = inject(MatDialog);
  private helpRef: MatDialogRef<CanvasHelpComponent> | null = null;
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  /** Present mode: the model can be looked at, navigated and highlighted, not changed. */
  readonly readonly = input(false);

  private readonly svgEl = viewChild.required<ElementRef<SVGSVGElement>>('svgCanvas');
  private readonly nodeLayer = viewChild(CanvasNodesComponent);
  private readonly annotationLayer = viewChild(CanvasAnnotationsComponent);

  /** Asks the page to open the properties panel on this state's test cases. */
  readonly revealTests = output<void>();
  /** Asks the page to un-collapse the properties panel. */
  readonly revealProperties = output<void>();

  // ── Viewport (see canvas-viewport.ts) ─────────────────────────────────
  private readonly view = new CanvasViewport(this.store, {
    svg: () => this.svgEl()?.nativeElement,
    changed: () => this.cdr.markForCheck(),
  });
  readonly panX = this.view.panX;
  readonly panY = this.view.panY;
  readonly zoom = this.view.zoom;
  /** Size of the canvas on screen, kept current by a ResizeObserver. */
  readonly canvasSize = this.view.canvasSize;
  readonly currentView = this.view.current;
  readonly transform = () => this.view.transform();
  zoomIn(): void { this.view.zoomIn(); }
  zoomOut(): void { this.view.zoomOut(); }
  resetView(): void { this.view.resetView(); }
  centerView(): void { this.view.centerView(); }
  zoomToFit(): void { this.view.zoomToFit(); }
  zoomToSelection(): void { this.view.zoomToSelection(); }
  panToPoint(p: { x: number; y: number }): void { this.view.panToPoint(p); }
  /** Pans, without touching zoom, so the state or transition `id` is on screen. */
  revealElement(id: string): void { this.view.revealElement(id); }
  onWheel(e: WheelEvent): void { this.view.wheel(e); }

  // ── Tool, snapping, overlays ──────────────────────────────────────────
  readonly tool = signal<CanvasTool>('select');
  /** Remembered per browser. Alt suspends it while dragging. */
  readonly snapOn = signal(readJson<boolean>('editor-snap') ?? true);
  /** Remembered per browser; a convenience, not part of the model. */
  readonly minimapOn = signal(readJson<boolean>('editor-minimap') ?? true);
  readonly helpOpen = signal(false);
  readonly searchOpen = signal(false);
  readonly helpRows = HELP_ROWS;

  setTool(tool: CanvasTool): void {
    this.tool.set(tool);
    // Anything half-started with the other tool would be stranded.
    this.pointer.cancelGestures();
  }

  toggleSnap(): void {
    this.snapOn.update(v => !v);
    writeJson('editor-snap', this.snapOn());
  }

  toggleMinimap(): void {
    this.minimapOn.update(v => !v);
    writeJson('editor-minimap', this.minimapOn());
  }

  openSearch(): void { this.searchOpen.set(true); }

  closeSearch(): void {
    this.searchOpen.set(false);
    this.host.nativeElement.querySelector<HTMLElement>('.canvas-wrap')?.focus();
  }

  /** A search hit: select it and bring it into view. */
  showHit(hit: SearchHit): void {
    this.store.select(hit.id, hit.type);
    this.revealElement(hit.id);
  }

  // ── Pointer gestures (see canvas-pointer.ts) ──────────────────────────
  protected readonly pointer = new CanvasPointer({
    store: this.store,
    view: this.view,
    readonly: () => this.readonly(),
    tool: () => this.tool(),
    snapOn: () => this.snapOn(),
    visibleNodes: () => this.visibleNodes(),
    geometries: () => this.geometries(),
    editingId: () => this.editNodeId(),
    svg: () => this.svgEl()?.nativeElement,
    changed: () => this.cdr.markForCheck(),
  });
  readonly drawing = this.pointer.drawing;
  readonly reconnecting = this.pointer.reconnecting;
  readonly marquee = this.pointer.marquee;
  /** Guide lines while a dragged state is lined up with a neighbour. */
  readonly guides = this.pointer.guides;
  canvasCursor(): string | null { return this.pointer.canvasCursor(); }
  onNodeMouseDown(e: MouseEvent, node: CanvasNode): void { this.pointer.onNodeMouseDown(e, node); }
  onConnectorMouseDown(e: MouseEvent, node: CanvasNode, anchor: Anchor): void {
    this.pointer.onConnectorMouseDown(e, node, anchor);
  }

  @HostListener('document:mousemove', ['$event'])
  onDocMouseMove(e: MouseEvent): void { this.pointer.onDocMouseMove(e); }

  @HostListener('document:mouseup', ['$event'])
  onDocMouseUp(e: MouseEvent): void { this.pointer.onDocMouseUp(e); }

  constructor() {
    const destroyRef = inject(DestroyRef);
    afterNextRender(() => {
      const svg = this.svgEl().nativeElement;
      const measure = () => this.view.measure(svg);
      measure();
      if (typeof ResizeObserver !== 'undefined') {
        const ro = new ResizeObserver(measure);
        ro.observe(svg);
        destroyRef.onDestroy(() => ro.disconnect());
      }
    });
    // Label widths depend on the web font, which may arrive after first paint.
    void document.fonts?.ready.then(() => this.store.refitNodes());
    // Bring an element into view when something else (e.g. a validation row) asks.
    effect(() => {
      const req = this.store.revealRequest();
      if (req) untracked(() => this.revealElement(req.id));
    });
    // The shortcuts (`?`) open in a Material dialog; closing it clears the toolbar's pressed state.
    effect(() => {
      if (this.helpOpen()) {
        untracked(() => {
          if (this.helpRef) return;
          const ref = this.dialog.open(CanvasHelpComponent, { autoFocus: 'first-tabbable' });
          this.helpRef = ref;
          ref.afterClosed().subscribe(() => {
            this.helpRef = null;
            this.helpOpen.set(false);
          });
        });
      } else {
        untracked(() => this.helpRef?.close());
      }
    });
    destroyRef.onDestroy(() => this.helpRef?.close());
  }

  // ── What is drawn ─────────────────────────────────────────────────────
  /** States folded into a collapsed group. */
  readonly hiddenNodeIds = computed(() => new Set(this.store.hiddenBy().keys()));
  readonly visibleNodes = computed(() => {
    const hidden = this.hiddenNodeIds();
    return this.store.nodes().filter(n => !hidden.has(n.id));
  });
  readonly minimapBoxes = computed<Box[]>(() => [
    ...this.visibleNodes(),
    ...this.store.groups().filter(g => g.collapsed).map(collapsedNode),
  ]);

  /**
   * Path, label and handle points of every visible transition (see
   * edge-geometry). An end inside a collapsed group attaches to the group's
   * box; a transition with both ends in the same collapsed group is hidden.
   */
  readonly geometries = computed(() => {
    const hiddenBy = this.store.hiddenBy();
    const end = (id: string) => {
      const g = hiddenBy.get(id);
      return g ? collapsedNode(g) : this.store.nodeById(id);
    };
    const loops = loopIndices(this.store.edges());
    const out = new Map<string, EdgeGeometry>();
    for (const e of this.store.edges()) {
      const gf = hiddenBy.get(e.fromId), gt = hiddenBy.get(e.toId);
      if (gf && gf === gt) continue;
      const from = end(e.fromId);
      const to = end(e.toId);
      if (!from || !to) continue;
      // Waypoints belong to the full layout; a folded end gets a plain line.
      const shown = gf || gt ? { ...e, waypoints: undefined, fromAnchor: gf ? undefined : e.fromAnchor,
        toAnchor: gt ? undefined : e.toAnchor } : e;
      out.set(e.id, edgeGeometry(shown, from, to, loops.get(e.id) ?? 0));
    }
    return out;
  });

  edgeAriaLabel(edge: CanvasEdge): string {
    let label = 'Transition: ' + edge.label;
    if (this.store.isUncoveredTransition(edge.id)) label += ', not covered by any test case';
    const steps = this.store.pathSteps(edge.id);
    if (steps?.length) label += ', path step ' + steps.join(', ');
    return label;
  }

  isSelected(id: string): boolean { return this.store.isSelectedId(id); }

  // ── Quick bar (drag sources) ──────────────────────────────────────────
  /** Kind currently being dragged out of the palette: a state or an annotation. */
  readonly dragKind = signal<StateKind | AnnotationKind | null>(null);
  readonly dragOver = signal(false);

  onPaletteDragStart(e: DragEvent, kind: StateKind | AnnotationKind): void {
    this.dragKind.set(kind);
    e.dataTransfer?.setData('text/plain', kind);
    if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copy';
  }

  onPaletteDragEnd(): void {
    this.dragKind.set(null);
    this.dragOver.set(false);
  }

  onCanvasDragOver(e: DragEvent): void {
    if (this.readonly()) return;
    if (!this.dragKind()) return;
    e.preventDefault();                       // required to allow the drop
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    if (!this.dragOver()) this.dragOver.set(true);
  }

  onCanvasDragLeave(): void { this.dragOver.set(false); }

  /** Drop a palette shape onto the canvas at the cursor. */
  onCanvasDrop(e: DragEvent): void {
    if (this.readonly()) return;
    e.preventDefault();
    const kind = this.dragKind()
      ?? (e.dataTransfer?.getData('text/plain') as StateKind | AnnotationKind | undefined)
      ?? null;
    this.dragOver.set(false);
    this.dragKind.set(null);
    if (!kind) return;

    if (kind === 'note' || kind === 'text') {
      const { w, h } = ANNOTATION_SIZE[kind];
      const at = this.view.toCanvas(e);
      const a = this.store.addAnnotation(kind, at.x - w / 2, at.y - h / 2);
      this.store.select(a.id, 'annotation');
      this.cdr.markForCheck();
      this.editAnnotation(a.id);
      return;
    }

    const shape = SHAPE_FOR_KIND[kind];
    const { w, h } = SIZE_FOR_SHAPE[shape];
    const pt = this.view.toCanvas(e);
    const node = this.store.addNode(kind, pt.x - w / 2, pt.y - h / 2);
    this.store.select(node.id, 'node');
    this.cdr.markForCheck();
  }

  // ── Toolbar and selection bar actions ─────────────────────────────────
  addNode(kind: StateKind): void {
    const at = this.view.middle();
    const node = this.store.addNode(kind, at.x - NODE_W / 2, at.y - NODE_H / 2);
    this.store.select(node.id, 'node');
  }

  /** Tidy the diagram into layers. */
  alignDiagram(): void { this.store.autoLayout(); }

  /** Delete everything selected, one or many. */
  deleteSelected(): void { this.store.deleteSelection(); }

  alignSelection(mode: AlignMode): void { this.store.alignSelection(mode); }

  groupSelection(): void {
    const g = this.store.groupSelection();
    if (g) this.revealProperties.emit();
  }

  /** Apply a border colour to the selected state. */
  applyColor(value: string | null, nodeId?: string): void {
    const id = nodeId ?? (this.store.selected()?.type === 'node' ? this.store.selected()!.id : null);
    if (!id) return;
    this.store.setStyle([id], 'stroke', value);
  }

  /** Change the shape of the selected state. */
  applyShape(shape: NodeShape, nodeId?: string): void {
    const id = nodeId ?? (this.store.selected()?.type === 'node' ? this.store.selected()!.id : null);
    if (!id) return;
    this.store.checkpoint();
    this.store.updateNode(id, { shape });
  }

  /** Mass colour: the whole selection when several, else just the one. */
  applySelectionColor(value: string | null): void {
    if (this.store.hasMultiSelection()) this.store.colorSelection(value);
    else this.applyColor(value);
  }

  fitGroup(id: string): void { this.store.fitGroup(id); }

  /** Remove the grouping; the states stay. */
  deleteGroup(id: string): void { this.store.ungroup(id); }

  // ── Context menu (see canvas-context-menu.ts, canvas-menu-actions.ts) ─
  readonly contextMenu = signal<ContextMenu | null>(null);
  /** Text for the live region; a screen reader reads it when it changes. */
  readonly announcement = signal('');
  /** Where focus goes back to when a keyboard-opened menu closes. */
  private menuReturnFocus: HTMLElement | null = null;

  openContextMenu(e: MouseEvent, type: 'canvas' | 'node' | 'edge' | 'group', targetId: string | null = null): void {
    e.preventDefault();
    e.stopPropagation();
    this.menuReturnFocus = null;
    this.openMenuAt(e.clientX, e.clientY, type, targetId);
  }

  /**
   * Shift+F10 or the ContextMenu key (WCAG 2.1.1): the menu of the selected
   * state or transition, or of the canvas, with focus on its first item.
   */
  openMenuFromKeyboard(): void {
    const node = this.store.selectedNode();
    const edge = node ? null : this.store.selectedEdge();
    const [type, id] = node ? ['node' as const, node.id] : edge ? ['edge' as const, edge.id] : ['canvas' as const, null];
    const r = this.svgEl().nativeElement.getBoundingClientRect();
    this.menuReturnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    this.openMenuAt(r.left + r.width / 3, r.top + r.height / 3, type, id);
  }

  /**
   * The menu closes itself on Escape or an outside click and reports it;
   * focus then goes back to where it was before the menu opened.
   */
  onMenuShow(show: boolean): void {
    if (!show) this.closeContextMenu();
  }

  private openMenuAt(clientX: number, clientY: number, type: 'canvas' | 'node' | 'edge' | 'group', targetId: string | null): void {
    // Every entry changes the model; present mode has none.
    if (this.readonly()) return;
    const pt = this.view.toCanvas({ clientX, clientY } as MouseEvent);
    this.contextMenu.set({ pos: { x: clientX, y: clientY }, canvasX: pt.x, canvasY: pt.y, type, targetId });
    this.cdr.markForCheck();
  }

  closeContextMenu(): void {
    const reopenFocus = this.contextMenu() ? this.menuReturnFocus : null;
    this.contextMenu.set(null);
    this.menuReturnFocus = null;
    reopenFocus?.focus();
    this.cdr.markForCheck();
  }

  runMenuAction(action: string): void {
    const m = this.contextMenu();
    this.closeContextMenu();
    if (!m) return;
    this.announcement.set(ACTION_ANNOUNCEMENT[action] ?? (action.startsWith('shape-') ? 'Shape changed' : 'Done'));
    runMenuAction({
      store: this.store,
      startEdit: (id, label) => this.startEdit(id, label),
      startDrawing: (node, anchor) => this.pointer.startDrawing(node, anchor),
      addBendPoint: (id, pt) => this.pointer.addBendPoint(id, pt),
      resetView: () => this.resetView(),
      applyShape: (shape, id) => this.applyShape(shape, id),
    }, action, m);
  }

  @HostListener('document:mousedown', ['$event'])
  onDocMouseDown(e: MouseEvent): void {
    // Belt and braces for the focus above: whatever happens to focus, a click
    // outside the label editor commits it, so editing cannot get stuck.
    if (this.editNodeId() !== null
        && !(e.target as Element).closest('.node-edit-input')) {
      this.finishEdit();
    }
    if (this.contextMenu()) {
      const menu = (e.target as Element).closest('.canvas-menu');
      if (!menu) this.closeContextMenu();
    }
  }

  // ── Keyboard (see state/shortcuts.ts) ──────────────────────────────────
  /** End of the current burst of arrow-key moves: one undo step per burst. */
  private moveBurstUntil = 0;

  /** True while keyboard focus is inside the canvas. */
  private hasFocus(): boolean {
    const active = document.activeElement;
    return !!active && this.host.nativeElement.contains(active);
  }

  @HostListener('document:keydown', ['$event'])
  onKeyDown(e: KeyboardEvent): void {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement
        || e.target instanceof HTMLSelectElement) return;
    const hit = SHORTCUTS.find(s => s.match(e) && (!s.focus || this.hasFocus()));
    if (!hit) return;
    if (this.readonly() && EDIT_SHORTCUTS.has(hit.id)) return;
    switch (hit.id) {
      case 'undo': e.preventDefault(); this.store.undo(); break;
      case 'redo': e.preventDefault(); this.store.redo(); break;
      case 'select-all': e.preventDefault(); this.store.selectAll(); break;
      case 'group': e.preventDefault(); this.groupSelection(); break;
      case 'tool-select': this.setTool('select'); break;
      case 'tool-pan': this.setTool('pan'); break;
      case 'delete': if (this.editNodeId() === null) this.deleteSelected(); break;
      case 'escape':
        this.cancelEdit(); this.pointer.cancelGestures(); this.closeContextMenu(); this.helpOpen.set(false);
        this.store.clearHighlight();
        break;
      case 'context-menu': e.preventDefault(); this.openMenuFromKeyboard(); break;
      case 'zoom-fit': e.preventDefault(); this.zoomToFit(); break;
      case 'zoom-selection': e.preventDefault(); this.zoomToSelection(); break;
      case 'zoom-in': e.preventDefault(); this.zoomIn(); break;
      case 'zoom-out': e.preventDefault(); this.zoomOut(); break;
      case 'search': e.preventDefault(); this.openSearch(); break;
      case 'next-state': e.preventDefault(); this.stepState(1); break;
      case 'prev-state': e.preventDefault(); this.stepState(-1); break;
      case 'next-transition': e.preventDefault(); this.stepTransition(); break;
      case 'rename': {
        const n = this.store.selectedNode();
        if (n) { e.preventDefault(); this.startEdit(n.id, n.label); }
        const a = this.store.selectedAnnotation();
        if (a) { e.preventDefault(); this.editAnnotation(a.id); }
        break;
      }
      case 'move-left': case 'move-right': case 'move-up': case 'move-down': {
        const nodes = this.store.selectedNodes();
        if (!nodes.length) break;
        e.preventDefault();
        const step = e.shiftKey ? GRID * 10 : GRID;
        const dx = hit.id === 'move-left' ? -step : hit.id === 'move-right' ? step : 0;
        const dy = hit.id === 'move-up' ? -step : hit.id === 'move-down' ? step : 0;
        const now = Date.now();
        if (now > this.moveBurstUntil) this.store.checkpoint();
        this.moveBurstUntil = now + 500;
        for (const n of nodes) this.store.moveNode(n.id, n.x + dx, n.y + dy);
        break;
      }
      case 'help': this.helpOpen.update(v => !v); break;
    }
    this.cdr.markForCheck();
  }

  /** Selects and focuses the next (or previous) state in reading order. */
  private stepState(dir: 1 | -1): void {
    const order = readingOrder(this.store.nodes().filter(n => !this.hiddenNodeIds().has(n.id)));
    if (!order.length) return;
    const cur = order.findIndex(n => n.id === this.store.selectedNode()?.id);
    const next = order[cur < 0 ? (dir > 0 ? 0 : order.length - 1) : (cur + dir + order.length) % order.length];
    this.store.select(next.id, 'node');
    this.revealElement(next.id);
    this.focusNode(next.id);
  }

  private stepTransition(): void {
    const edges = this.store.edges().filter(e => this.geometries().has(e.id));
    if (!edges.length) return;
    const cur = edges.findIndex(e => e.id === this.store.selectedEdge()?.id);
    const next = edges[(cur + 1) % edges.length];
    this.store.select(next.id, 'edge');
    this.revealElement(next.id);
  }

  /** Moves keyboard focus to a state's element, after it has rendered. */
  private focusNode(id: string): void {
    setTimeout(() => {
      this.host.nativeElement.querySelector<SVGGElement>(`[data-node-id="${id}"]`)?.focus();
    });
  }


  /**
   * Double-clicking empty canvas centres the diagram in the viewport.
   *
   * It used to drop a new state, which made an easy gesture destructive on a
   * diagram the user was only trying to look at. States are added from the
   * palette, by dragging off a connector dot, or from "Add state here" in the
   * right-click menu — all of which say what they will do first.
   */
  onBgDblClick(e: MouseEvent): void {
    e.preventDefault();
    this.centerView();
  }

  /** Opens the text editor of an annotation (F2, or after dropping a new one). */
  editAnnotation(id: string): void { this.annotationLayer()?.edit(id); }

  // ── States ────────────────────────────────────────────────────────────
  /** Clicking a highlighted state opens its test cases, ready to add one. */
  onNodeClick(e: MouseEvent, node: CanvasNode): void {
    const down = this.pointer.takeNodeDown();
    if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4) return;
    if (this.store.isUncoveredState(node.id)) this.revealTestsFor(node);
  }

  onNodeDblClick(e: MouseEvent, node: CanvasNode): void {
    e.stopPropagation();
    if (this.readonly()) return;
    this.startEdit(node.id, node.label);
  }

  /**
   * Double-clicking a state's test chips reveals its test cases instead of
   * renaming the state, which is what a double-click elsewhere on it does.
   */
  revealTestsFor(node: CanvasNode): void {
    this.store.select(node.id, 'node');
    this.revealTests.emit();
  }

  /**
   * Double-clicking a transition opens it in the properties panel. Without
   * stopping propagation this would reach the canvas handler, which centres
   * the view.
   */
  onEdgeDblClick(e: MouseEvent, edge: CanvasEdge): void {
    e.stopPropagation();
    e.preventDefault();
    this.store.select(edge.id, 'edge');
    this.revealProperties.emit();
  }

  // ── Inline label edit ─────────────────────────────────────────────────
  readonly editNodeId = signal<string | null>(null);
  readonly editValue  = signal('');
  /** The name before editing began, restored if the edit is cancelled. */
  private editOriginal = '';

  startEdit(id: string, label: string): void {
    this.editNodeId.set(id);
    this.editValue.set(label);
    this.editOriginal = label;
    this.cdr.markForCheck();
    // Focus the input once it exists. Without this nothing has focus, so no
    // blur ever fires, editing never ends, and every shortcut that is
    // suppressed during editing — Delete above all — stays dead.
    setTimeout(() => this.nodeLayer()?.focusEditor());
  }

  finishEdit(): void {
    const id = this.editNodeId();
    if (!id) return;
    // trim() also drops trailing blank lines.
    const val = this.editValue().trim() || 'State';
    this.store.updateNode(id, { label: val });
    this.editNodeId.set(null);
  }

  cancelEdit(): void {
    const id = this.editNodeId();
    if (!id) return;
    this.store.updateNode(id, { label: this.editOriginal });
    this.editNodeId.set(null);
  }

  /** Typing updates the name as it goes, so the state resizes live. */
  onEditInput(value: string): void {
    this.editValue.set(value);
    const id = this.editNodeId();
    if (id) this.store.updateNode(id, { label: value });
  }

  onEditKeydown(e: KeyboardEvent): void {
    // Shift+Enter falls through to the textarea and inserts a line break.
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); this.finishEdit(); }
    if (e.key === 'Escape') { e.preventDefault(); this.cancelEdit(); }
  }
}
