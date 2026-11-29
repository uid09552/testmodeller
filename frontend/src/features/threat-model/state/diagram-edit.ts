/**
 * Edits of the data-flow diagram's layout, as pure functions from one layout to
 * the next: drags, style, shape, routing and fitting a zone. The component
 * keeps the result as its local layout and schedules the save.
 */
import {
  ElementStyle, NodeShape, withStyle,
} from '../../models/state/model-editor.store';
import { snapPosition } from '../../models/state/snapping';
import { StyleChange } from '../../models/components/style-section/style-section';
import { DiagramLayout, EdgeLayout, fitAround } from './diagram-layout';
import type { DiagramSel } from './diagram-geometry';
import type { Rect } from './threat-model-view';

const style = (s: ElementStyle | undefined, c: StyleChange) => withStyle(s, c.key, c.value);

/** Applies a style change to every selected element. */
export function styledLayout(layout: DiagramLayout, sel: DiagramSel[], c: StyleChange): DiagramLayout {
  const l = structuredClone(layout);
  for (const s of sel) {
    if (s.kind === 'node' && l.nodes[s.id]) l.nodes[s.id].style = style(l.nodes[s.id].style, c);
    if (s.kind === 'zone' && l.zones[s.id]) l.zones[s.id].style = style(l.zones[s.id].style, c);
    if (s.kind === 'edge') l.edges[s.id] = { ...(l.edges[s.id] ?? {}), style: style(l.edges[s.id]?.style, c) };
  }
  return l;
}

/** Removes the style of every selected element. */
export function unstyledLayout(layout: DiagramLayout, sel: DiagramSel[]): DiagramLayout {
  const l = structuredClone(layout);
  for (const s of sel) {
    if (s.kind === 'node' && l.nodes[s.id]) delete l.nodes[s.id].style;
    if (s.kind === 'zone' && l.zones[s.id]) delete l.zones[s.id].style;
    if (s.kind === 'edge' && l.edges[s.id]) delete l.edges[s.id].style;
  }
  return l;
}

/** The layout with component `id` drawn as `shape` (null: by its type), or null when it has no box. */
export function shapedLayout(layout: DiagramLayout, id: string, shape: NodeShape | null): DiagramLayout | null {
  const l = structuredClone(layout);
  if (!l.nodes[id]) return null;
  if (shape) l.nodes[id].shape = shape;
  else delete l.nodes[id].shape;
  return l;
}

/** The layout with `patch` merged into flow `id`'s drawing. */
export function patchedEdge(layout: DiagramLayout, id: string, patch: Partial<EdgeLayout>): DiagramLayout {
  return { ...layout, edges: { ...layout.edges, [id]: { ...(layout.edges[id] ?? {}), ...patch } } };
}

/** The layout with component `id` moved by (dx, dy). */
export function nudgedLayout(layout: DiagramLayout, id: string, dx: number, dy: number): DiagramLayout {
  const r = layout.nodes[id];
  return { ...layout, nodes: { ...layout.nodes, [id]: { ...r, x: r.x + dx, y: r.y + dy } } };
}

/** The layout with zone `id` shrunk or grown to wrap the boxes of its members; null when it has none. */
export function fittedZoneLayout(layout: DiagramLayout, id: string, members: Rect[]): DiagramLayout | null {
  const r = fitAround(members);
  if (!r) return null;
  return { ...layout, zones: { ...layout.zones, [id]: { ...layout.zones[id], ...r } } };
}

// ── Drags ─────────────────────────────────────────────────────────────────

/**
 * Dragging component `id` to canvas point `p` (`grab` is where inside it was
 * pressed): it snaps to the others unless `free`, and every selected component
 * moves with it.
 */
export function draggedNodes(
  start: DiagramLayout, id: string, selectedIds: string[], grab: { dx: number; dy: number },
  p: { x: number; y: number }, free: boolean, zoom: number,
): DiagramLayout {
  const l = structuredClone(start);
  const r = start.nodes[id];
  const others = Object.entries(start.nodes).filter(([k]) => !selectedIds.includes(k)).map(([, b]) => b);
  const to = { x: p.x - grab.dx, y: p.y - grab.dy };
  const s = free ? to : snapPosition({ ...r, ...to }, others, 6 / zoom);
  const dx = s.x - r.x, dy = s.y - r.y;
  for (const k of selectedIds.includes(id) ? selectedIds : [id]) {
    const n = start.nodes[k];
    if (n) l.nodes[k] = { ...n, x: n.x + dx, y: n.y + dy };
  }
  return l;
}

/** Dragging zone `id` by (dx, dy): its components go with it. */
export function draggedZone(
  start: DiagramLayout, id: string, memberIds: string[], dx: number, dy: number,
): DiagramLayout {
  const l = structuredClone(start);
  const zr = l.zones[id];
  l.zones[id] = { ...zr, x: zr.x + dx, y: zr.y + dy };
  for (const m of memberIds) l.nodes[m] = { ...l.nodes[m], x: l.nodes[m].x + dx, y: l.nodes[m].y + dy };
  return l;
}

/** Resizing zone `id` from its bottom-right corner by (dx, dy) canvas units. */
export function resizedZone(
  current: DiagramLayout, id: string, start: Rect, dx: number, dy: number,
): DiagramLayout {
  const w = Math.max(120, start.w + dx);
  const h = Math.max(80, start.h + dy);
  return { ...current, zones: { ...current.zones, [id]: { ...current.zones[id], ...start, w, h } } };
}
