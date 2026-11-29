import { signal } from '@angular/core';
import {
  Anchor, anchorPoint, CanvasEdge, CanvasGroup, CanvasNode, ModelEditorStore, NODE_H, NODE_W, nearestAnchor,
  ResizeHandle,
} from '../../state/model-editor.store';
import { curveThrough, EdgeGeometry, insertIndex } from '../../state/edge-geometry';
import { Guide, snapPosition } from '../../state/snapping';
import type { AnnotationGrab } from '../canvas-annotations/canvas-annotations';
import type { EdgeGrab } from '../canvas-edges/canvas-edges';
import type { CanvasViewport } from './canvas-viewport';
import {
  CanvasTool, DragState, DrawEdge, GroupDrag, GroupResize, Marquee, NoteResize, Reconnect,
} from './canvas-types';

/** What the pointer handling needs from the canvas that owns it. */
export interface PointerHost {
  readonly store: ModelEditorStore;
  readonly view: CanvasViewport;
  readonly: () => boolean;
  tool: () => CanvasTool;
  snapOn: () => boolean;
  /** States not folded into a collapsed group. */
  visibleNodes: () => CanvasNode[];
  geometries: () => Map<string, EdgeGeometry>;
  /** The state whose label is being edited, if any. */
  editingId: () => string | null;
  svg: () => SVGSVGElement | undefined;
  /** State changed outside a template event: schedule a check. */
  changed: () => void;
}

type RoutingDrag =
  | { kind: 'bend'; edgeId: string }
  | { kind: 'waypoint'; edgeId: string; index: number }
  | { kind: 'label'; edgeId: string; startX: number; startY: number; dx: number; dy: number };

/**
 * Everything the mouse does on the canvas: panning, marquee selection, moving
 * and resizing states, groups and notes, drawing and re-attaching transitions,
 * and dragging the bend, waypoints and label of a transition.
 *
 * Presses start a gesture (a signal below), the document-level move and up
 * handlers carry it on and end it. The canvas wires the events and owns the
 * view, the tool and the label editor; this owns the gestures.
 */
export class CanvasPointer {
  readonly drag         = signal<DragState | null>(null);
  readonly drawing      = signal<DrawEdge | null>(null);
  readonly reconnecting = signal<Reconnect | null>(null);
  readonly marquee      = signal<Marquee | null>(null);
  /** Guide lines while a dragged state is lined up with a neighbour. */
  readonly guides       = signal<Guide[]>([]);
  private readonly noteResize  = signal<NoteResize | null>(null);
  private readonly groupDrag   = signal<GroupDrag | null>(null);
  private readonly groupResize = signal<GroupResize | null>(null);
  private readonly panning     = signal<{ sx: number; sy: number; px: number; py: number } | null>(null);
  private readonly routingDrag = signal<RoutingDrag | null>(null);
  /** Where the last press on a state began, so a drag is not taken for a click. */
  private nodeDownAt: { x: number; y: number } | null = null;

  constructor(private readonly h: PointerHost) {}

  private get store(): ModelEditorStore { return this.h.store; }

  /** Drops half-started gestures, e.g. when the tool changes. */
  cancelGestures(): void {
    this.drawing.set(null);
    this.reconnecting.set(null);
    this.marquee.set(null);
  }

  /** Cursor for the canvas: the tool, unless something is already happening. */
  canvasCursor(): string | null {
    if (this.drawing() || this.reconnecting()) return 'crosshair';
    if (this.panning()) return 'grabbing';
    return this.h.tool() === 'pan' ? 'grab' : null;
  }

  /** Where the last press on a state began; reading it clears it. */
  takeNodeDown(): { x: number; y: number } | null {
    const down = this.nodeDownAt;
    this.nodeDownAt = null;
    return down;
  }

  /** True while the hand tool should take a left-drag, whatever it lands on. */
  private handTool(e: MouseEvent): boolean {
    return this.h.tool() === 'pan' && e.button === 0;
  }

  /** Starts a pan from this event. Returns true when it took the event. */
  startPan(e: MouseEvent): boolean {
    e.preventDefault();
    e.stopPropagation();
    this.panning.set({ sx: e.clientX, sy: e.clientY, px: this.h.view.panX(), py: this.h.view.panY() });
    return true;
  }

  // ── Canvas background ────────────────────────────────────────────────
  onBgMouseDown(e: MouseEvent): void {
    // Middle-mouse, Shift/Alt + left, or the hand tool pans. Plain left-drag
    // marquee-selects.
    const wantsPan =
      e.button === 1 || (e.button === 0 && (e.shiftKey || e.altKey || this.h.tool() === 'pan'));
    if (wantsPan) {
      e.preventDefault();
      this.panning.set({ sx: e.clientX, sy: e.clientY, px: this.h.view.panX(), py: this.h.view.panY() });
      return;
    }
    if (e.button !== 0) return;

    const additive = e.ctrlKey || e.metaKey;
    if (!additive) this.store.deselect();
    const pt = this.h.view.toCanvas(e);
    this.marquee.set({ x0: pt.x, y0: pt.y, x1: pt.x, y1: pt.y, additive });
  }

  /** Normalised marquee rect for rendering. */
  marqueeRect(): { x: number; y: number; w: number; h: number } | null {
    const m = this.marquee();
    if (!m) return null;
    return {
      x: Math.min(m.x0, m.x1),
      y: Math.min(m.y0, m.y1),
      w: Math.abs(m.x1 - m.x0),
      h: Math.abs(m.y1 - m.y0),
    };
  }

  // ── Groups ────────────────────────────────────────────────────────────
  onGroupMouseDown(e: MouseEvent, group: CanvasGroup): void {
    if (this.h.readonly()) { this.startPan(e); return; }
    if (e.button !== 0) return;
    if (this.handTool(e)) { this.startPan(e); return; }
    e.stopPropagation();
    if (e.ctrlKey || e.metaKey) this.store.toggleSelect(group.id, 'group');
    else this.store.select(group.id, 'group');
    const pt = this.h.view.toCanvas(e);
    this.groupDrag.set({ groupId: group.id, startX: pt.x, startY: pt.y });
  }

  /** Begin resizing a group from one of its handles. */
  onGroupResizeStart(e: MouseEvent, group: CanvasGroup, handle: ResizeHandle): void {
    if (e.button !== 0) return;
    if (this.handTool(e)) { this.startPan(e); return; }
    e.stopPropagation();
    e.preventDefault();
    this.store.select(group.id, 'group');
    this.store.checkpoint();
    const pt = this.h.view.toCanvas(e);
    this.groupResize.set({
      groupId: group.id, handle,
      startX: pt.x, startY: pt.y,
      orig: { x: group.x, y: group.y, w: group.w, h: group.h },
    });
  }

  // ── States and notes ──────────────────────────────────────────────────
  onNodeMouseDown(e: MouseEvent, node: CanvasNode): void {
    if (e.button !== 0) return;
    // The hand tool pans from anywhere, so grabbing a state moves the view
    // rather than the state.
    if (this.handTool(e)) { this.startPan(e); return; }
    // Present mode: dragging anywhere pans; a click still selects.
    if (this.h.readonly()) { this.store.select(node.id, 'node'); this.startPan(e); return; }
    e.stopPropagation();
    this.nodeDownAt = { x: e.clientX, y: e.clientY };
    if (this.h.editingId() === node.id) return;

    if (e.ctrlKey || e.metaKey) {
      this.store.toggleSelect(node.id, 'node');
      return;                                  // toggling does not start a drag
    }

    // Dragging a member of a multi-selection moves the whole selection.
    if (!this.store.isSelectedId(node.id)) this.store.select(node.id, 'node');

    const pt = this.h.view.toCanvas(e);
    const others = this.store.selectedNodes()
      .filter(n => n.id !== node.id)
      .map(n => ({ id: n.id, x: n.x, y: n.y }));
    const notes = this.store.selectedAnnotations().map(a => ({ id: a.id, x: a.x, y: a.y }));
    this.drag.set({
      nodeId: node.id, startX: pt.x, startY: pt.y,
      origX: node.x, origY: node.y, others, notes,
    });
  }

  /** A note or text box, or one of its handles, was pressed. */
  onAnnotationGrab(g: AnnotationGrab): void {
    const e = g.event;
    const a = g.annotation;
    if (this.h.readonly()) { this.store.select(a.id, 'annotation'); this.startPan(e); return; }
    if (this.handTool(e)) { this.startPan(e); return; }
    e.stopPropagation();
    const pt = this.h.view.toCanvas(e);
    if (g.kind === 'resize') {
      this.store.select(a.id, 'annotation');
      this.store.checkpoint();
      this.noteResize.set({
        id: a.id, handle: g.handle, startX: pt.x, startY: pt.y,
        orig: { x: a.x, y: a.y, w: a.w, h: a.h },
      });
      return;
    }
    if (e.ctrlKey || e.metaKey) { this.store.toggleSelect(a.id, 'annotation'); return; }
    // Dragging a member of a multi-selection moves the whole selection.
    if (!this.store.isSelectedId(a.id)) this.store.select(a.id, 'annotation');
    this.drag.set({
      nodeId: a.id, isNote: true, startX: pt.x, startY: pt.y, origX: a.x, origY: a.y,
      others: this.store.selectedNodes().map(n => ({ id: n.id, x: n.x, y: n.y })),
      notes: this.store.selectedAnnotations().filter(x => x.id !== a.id).map(x => ({ id: x.id, x: x.x, y: x.y })),
    });
  }

  // ── Transitions ───────────────────────────────────────────────────────
  /** Starts drawing a transition from a connector dot of `node`. */
  startDrawing(node: CanvasNode, anchor: Anchor): void {
    const p = anchorPoint(node, anchor);
    this.drawing.set({
      fromId: node.id, fromAnchor: anchor,
      x1: p.x, y1: p.y, x2: p.x, y2: p.y,
    });
  }

  onConnectorMouseDown(e: MouseEvent, node: CanvasNode, anchor: Anchor): void {
    if (this.h.readonly()) return;
    if (this.handTool(e)) { this.startPan(e); return; }
    e.stopPropagation();
    this.startDrawing(node, anchor);
  }

  /** Alt+click on the line adds a bend point there. */
  onEdgeClick(e: MouseEvent, edge: CanvasEdge): void {
    e.stopPropagation();
    this.store.select(edge.id, 'edge');
    if (e.altKey && !this.h.readonly()) this.addBendPoint(edge.id, this.h.view.toCanvas(e));
  }

  /** Public endpoint accessor for the drag handles. */
  edgeEndpoint(e: CanvasEdge, end: 'from' | 'to'): { x: number; y: number } | null {
    const g = this.h.geometries().get(e.id);
    return g ? (end === 'from' ? g.src : g.tgt) : null;
  }

  /** A handle of a transition was pressed: start the matching drag. */
  onEdgeGrab(g: EdgeGrab): void {
    if (this.h.readonly()) return;
    if (this.handTool(g.event)) { this.startPan(g.event); return; }
    if (g.kind === 'endpoint') { this.onEndpointMouseDown(g.event, g.edge, g.end); return; }
    this.store.select(g.edge.id, 'edge');
    this.store.checkpoint();
    if (g.kind === 'bend') {
      this.routingDrag.set({ kind: 'bend', edgeId: g.edge.id });
    } else if (g.kind === 'waypoint') {
      this.routingDrag.set({ kind: 'waypoint', edgeId: g.edge.id, index: g.index });
    } else {
      const pt = this.h.view.toCanvas(g.event);
      const o = g.edge.labelOffset ?? { dx: 0, dy: 0 };
      this.routingDrag.set({ kind: 'label', edgeId: g.edge.id, startX: pt.x, startY: pt.y, dx: o.dx, dy: o.dy });
    }
  }

  private moveRoutingDrag(pt: { x: number; y: number }): void {
    const r = this.routingDrag();
    if (!r) return;
    if (r.kind === 'bend') {
      const g = this.h.geometries().get(r.edgeId);
      if (g) this.store.setEdgeCurveLive(r.edgeId, curveThrough(g.src, g.tgt, pt));
    } else if (r.kind === 'waypoint') {
      this.store.moveWaypointLive(r.edgeId, r.index, pt);
    } else {
      this.store.setLabelOffsetLive(r.edgeId, r.dx + pt.x - r.startX, r.dy + pt.y - r.startY);
    }
  }

  /** Adds a bend point at `pt`, on the segment of the route nearest to it. */
  addBendPoint(edgeId: string, pt: { x: number; y: number }): void {
    const e = this.store.edgeById(edgeId);
    const g = this.h.geometries().get(edgeId);
    if (!e || !g || e.fromId === e.toId) return;
    this.store.addWaypoint(edgeId, insertIndex(g.src, e.waypoints ?? [], g.tgt, pt), pt);
  }

  /** Grab one end of a transition to re-attach it elsewhere. */
  onEndpointMouseDown(ev: MouseEvent, edge: CanvasEdge, end: 'from' | 'to'): void {
    if (this.handTool(ev)) { this.startPan(ev); return; }
    ev.stopPropagation();
    ev.preventDefault();
    const p = this.edgeEndpoint(edge, end);
    if (!p) return;
    this.store.select(edge.id, 'edge');
    this.reconnecting.set({ edgeId: edge.id, end, x: p.x, y: p.y });
  }

  /** Ghost line from the fixed end to the cursor while reconnecting. */
  reconnectPath(): string {
    const r = this.reconnecting();
    if (!r) return '';
    const edge = this.store.edgeById(r.edgeId);
    if (!edge) return '';
    const fixed = this.edgeEndpoint(edge, r.end === 'from' ? 'to' : 'from');
    if (!fixed) return '';
    return `M ${fixed.x} ${fixed.y} L ${r.x} ${r.y}`;
  }

  /** The ghost line of a transition being drawn. */
  drawingPath(): string {
    const d = this.drawing();
    if (!d) return '';
    return `M ${d.x1} ${d.y1} L ${d.x2} ${d.y2}`;
  }

  // ── Node drop target (when drawing) ──────────────────────────────────
  onNodeMouseUp(e: MouseEvent, node: CanvasNode): void {
    const r = this.reconnecting();
    if (r) {
      const pt = this.h.view.toCanvas(e);
      const anchor = nearestAnchor(node, pt.x, pt.y);
      this.store.checkpoint();
      this.store.updateEdge(r.edgeId, r.end === 'from'
        ? { fromId: node.id, fromAnchor: anchor }
        : { toId: node.id,   toAnchor: anchor });
      this.reconnecting.set(null);
      return;
    }

    const d = this.drawing();
    if (!d) return;
    if (d.fromId !== node.id) {
      const pt = this.h.view.toCanvas(e);
      this.store.addEdge(d.fromId, node.id, d.fromAnchor, nearestAnchor(node, pt.x, pt.y));
    }
    this.drawing.set(null);
  }

  // ── Global mouse move / up ────────────────────────────────────────────
  onDocMouseMove(e: MouseEvent): void {
    const svg = this.h.svg();
    if (!svg) return;
    const view = this.h.view;

    const pan = this.panning();
    if (pan) {
      view.panX.set(pan.px + (e.clientX - pan.sx));
      view.panY.set(pan.py + (e.clientY - pan.sy));
      this.h.changed();
      return;
    }

    const mq = this.marquee();
    if (mq) {
      const pt = view.toCanvas(e);
      this.marquee.set({ ...mq, x1: pt.x, y1: pt.y });
      this.h.changed();
      return;
    }

    const gr = this.groupResize();
    if (gr) {
      const pt = view.toCanvas(e);
      this.store.resizeGroup(gr.groupId, gr.handle, gr.orig,
        pt.x - gr.startX, pt.y - gr.startY);
      this.h.changed();
      return;
    }

    const gd = this.groupDrag();
    if (gd) {
      const pt = view.toCanvas(e);
      this.store.moveGroup(gd.groupId, pt.x - gd.startX, pt.y - gd.startY);
      this.groupDrag.set({ ...gd, startX: pt.x, startY: pt.y });
      this.h.changed();
      return;
    }

    const nr = this.noteResize();
    if (nr) {
      const pt = view.toCanvas(e);
      this.store.resizeAnnotation(nr.id, nr.handle, nr.orig, pt.x - nr.startX, pt.y - nr.startY);
      this.h.changed();
      return;
    }

    const d = this.drag();
    if (d) {
      const pt = view.toCanvas(e);
      let dx = pt.x - d.startX, dy = pt.y - d.startY;
      // The whole move is one undo step, taken once it really moves.
      if (!d.moved && (dx || dy)) { this.store.checkpoint(); this.drag.set({ ...d, moved: true }); }
      // Snap the grabbed element; the rest of the selection keeps its offsets.
      const box = d.isNote ? this.store.annotationById(d.nodeId) : this.store.nodeById(d.nodeId);
      if (box && this.h.snapOn() && !e.altKey) {
        const moved = new Set([d.nodeId, ...d.others.map(o => o.id), ...d.notes.map(o => o.id)]);
        const snapped = snapPosition(
          { x: d.origX + dx, y: d.origY + dy, w: box.w, h: box.h },
          [...this.h.visibleNodes(), ...this.store.annotations()].filter(n => !moved.has(n.id)),
          6 / view.zoom(),
        );
        dx = snapped.x - d.origX;
        dy = snapped.y - d.origY;
        this.guides.set(snapped.guides);
      } else {
        this.guides.set([]);
      }
      if (d.isNote) this.store.moveAnnotation(d.nodeId, d.origX + dx, d.origY + dy);
      else this.store.moveNode(d.nodeId, d.origX + dx, d.origY + dy);
      for (const o of d.others) this.store.moveNode(o.id, o.x + dx, o.y + dy);
      for (const o of d.notes) this.store.moveAnnotation(o.id, o.x + dx, o.y + dy);
      this.h.changed();
    }

    const draw = this.drawing();
    if (draw) {
      const pt = view.toCanvas(e);
      this.drawing.set({ ...draw, x2: pt.x, y2: pt.y });
      this.h.changed();
    }

    const recon = this.reconnecting();
    if (recon) {
      const pt = view.toCanvas(e);
      this.reconnecting.set({ ...recon, x: pt.x, y: pt.y });
      this.h.changed();
    }

    if (this.routingDrag()) {
      this.moveRoutingDrag(view.toCanvas(e));
      this.h.changed();
    }
  }

  onDocMouseUp(e: MouseEvent): void {
    const mq = this.marquee();
    if (mq) {
      const hits = this.store.nodesInRect(mq.x0, mq.y0, mq.x1, mq.y1);
      const notes = this.store.annotationsInRect(mq.x0, mq.y0, mq.x1, mq.y1);
      // A click with no drag just clears; a drag selects what it covered.
      const dragged = Math.abs(mq.x1 - mq.x0) > 3 || Math.abs(mq.y1 - mq.y0) > 3;
      if (dragged) {
        if (mq.additive) {
          for (const id of hits) if (!this.store.isSelectedId(id)) this.store.toggleSelect(id, 'node');
          for (const id of notes) if (!this.store.isSelectedId(id)) this.store.toggleSelect(id, 'annotation');
        } else {
          this.store.selectItems(hits, notes);
        }
      }
      this.marquee.set(null);
    }

    if (this.drag()) this.drag.set(null);
    this.noteResize.set(null);
    this.guides.set([]);
    this.routingDrag.set(null);
    this.groupDrag.set(null);
    this.groupResize.set(null);
    this.panning.set(null);

    const draw = this.drawing();
    if (draw) {
      // A node's own (mouseup) clears `drawing` before this runs, so if it is
      // still set the transition was released on empty canvas: create the
      // target state there and connect it.
      const svg = this.h.svg();
      const pt = svg ? this.h.view.toCanvas(e) : null;
      // On a note or text box: no transition, and no new state under it.
      const onNote = !!pt && this.store.annotationsInRect(pt.x, pt.y, pt.x, pt.y).length > 0;
      if (svg && pt && !onNote && this.isInsideCanvas(e, svg)) {
        const node = this.store.addNodeWithEdge(
          draw.fromId, pt.x - NODE_W / 2, pt.y - NODE_H / 2, draw.fromAnchor,
        );
        if (node) this.store.select(node.id, 'node');
      }
      this.drawing.set(null);
    }
    // Released off any node: leave the transition where it was.
    if (this.reconnecting()) this.reconnecting.set(null);
    this.h.changed();
  }

  /** Guard so releasing over the properties panel does not create a state. */
  private isInsideCanvas(e: MouseEvent, svg: SVGSVGElement): boolean {
    const r = svg.getBoundingClientRect();
    return e.clientX >= r.left && e.clientX <= r.right
        && e.clientY >= r.top  && e.clientY <= r.bottom;
  }
}
