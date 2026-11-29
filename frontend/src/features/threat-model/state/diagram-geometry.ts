/**
 * What the data-flow diagram draws, worked out from the architecture and its
 * layout: the editor's node and edge shapes for a component and a flow, where a
 * crossing flow leaves its zone, and the zoom and pan maths. Pure, for tests.
 */
import type { ArchComponent, ArchComponentType, Flow } from '../../../core/api/threat-model-api';
import type { CanvasEdge, CanvasNode, NodeShape } from '../../models/state/model-editor.store';
import { facingSide } from '../../models/state/edge-geometry';
import { boundsOf, fitTo, MAX_ZOOM, MIN_ZOOM, View } from '../../models/state/viewport';
import { DiagramLayout, EdgeLayout, exitPoint } from './diagram-layout';
import { layerOf, Rect } from './threat-model-view';

export type DiagramKind = 'node' | 'edge' | 'zone';
/** One selected element of the diagram. */
export interface DiagramSel { kind: DiagramKind; id: string }

/** The shape a component is drawn with by default, by layer. */
export function shapeFor(t: ArchComponentType): 'box' | NodeShape {
  const layer = layerOf(t);
  if (layer === 'external') return 'box';
  if (layer === 'data') return 'cylinder';
  return 'rect';
}

/** The model editor's node for a component, at its place in the layout. */
export function canvasNode(c: ArchComponent, l: DiagramLayout): CanvasNode {
  const n = l.nodes[c.id];
  const s = n?.shape ?? shapeFor(c.type);
  return {
    id: c.id, label: c.name, kind: 'regular', x: n.x, y: n.y, w: n.w, h: n.h, tests: [],
    shape: s === 'box' ? 'rect' : s, style: n.style,
  };
}

export function centreOf(r: Rect): { x: number; y: number } {
  return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
}

/** The model editor's edge for a flow. A flow without stored dots joins the facing sides, never the centres. */
export function canvasEdge(f: Flow, from: CanvasNode, to: CanvasNode, e: EdgeLayout): CanvasEdge {
  return {
    id: f.id, fromId: from.id, toId: to.id, label: f.label ?? '',
    curve: e.curve ?? 0, routing: e.routing, style: e.style,
    fromAnchor: e.fromAnchor ?? facingSide(from, centreOf(to)),
    toAnchor: e.toAnchor ?? facingSide(to, centreOf(from)),
  };
}

/** Where a crossing flow leaves the source's zone (or enters the target's). */
export function crossingMarker(
  f: Flow, a: ArchComponent, b: ArchComponent, l: DiagramLayout,
  g: { src: { x: number; y: number }; tgt: { x: number; y: number } },
): { x: number; y: number } | null {
  if (!f.crossing.crosses) return null;
  if (a.zoneId && l.zones[a.zoneId]) {
    const p = exitPoint(g.src, g.tgt, l.zones[a.zoneId]) ?? exitPoint(centreOf(l.nodes[a.id]), g.tgt, l.zones[a.zoneId]);
    if (p) return p;
  }
  if (b.zoneId && l.zones[b.zoneId]) return exitPoint(g.tgt, g.src, l.zones[b.zoneId]) ?? exitPoint(centreOf(l.nodes[b.id]), g.src, l.zones[b.zoneId]);
  return null;
}

/** Width of a flow label's background: an estimate at the label's 11px font. */
export function labelWidth(text: string): number {
  return Math.round(text.length * 6.2 + 12);
}

// ── View ──────────────────────────────────────────────────────────────────

/** The view that shows `boxes` whole, or null when there is nothing to fit or no room. */
export function fittedView(boxes: Rect[], size: { w: number; h: number }): View | null {
  const b = boundsOf(boxes);
  return b && size.w && size.h ? fitTo(b, size.w, size.h) : null;
}

/** `v` zoomed by `f` around `at` (the middle of the view when absent), within the limits. */
export function zoomedView(v: View, f: number, size: { w: number; h: number }, at?: { x: number; y: number }): View {
  const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, v.zoom * f));
  const p = at ?? { x: size.w / 2, y: size.h / 2 };
  return { zoom, panX: p.x - (p.x - v.panX) * (zoom / v.zoom), panY: p.y - (p.y - v.panY) * (zoom / v.zoom) };
}

/** `v` panned so canvas point `p` is in the middle. */
export function viewCentredOn(v: View, p: { x: number; y: number }, size: { w: number; h: number }): View {
  return { zoom: v.zoom, panX: size.w / 2 - p.x * v.zoom, panY: size.h / 2 - p.y * v.zoom };
}
