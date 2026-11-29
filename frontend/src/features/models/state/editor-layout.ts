/** Placement algorithms of the editor: layered auto layout, align and distribute. Pure. */
import type { AlignMode, CanvasEdge, CanvasNode } from './editor-types';

/** Column gap has to clear the 72px edge-label pill at a transition's midpoint, plus its guard text. */
const COL_GAP  = 170;
/** The row gap keeps stacked labels from colliding. */
const ROW_GAP  = 80;
const ORIGIN_X = 80;
const ORIGIN_Y = 80;

/**
 * Layers for the diagram: BFS depth from the initial state fixes the column,
 * and nodes keep their relative vertical order within a column so the result
 * still resembles what the user had. Returns the new position per state id.
 */
export function layeredPositions(nodes: CanvasNode[], edges: CanvasEdge[]): Map<string, { x: number; y: number }> {
  const byId = new Map(nodes.map(n => [n.id, n]));

  // Pick roots: the initial state, else anything with no incoming edge.
  const targets = new Set(edges.map(e => e.toId));
  let roots = nodes.filter(n => n.kind === 'initial').map(n => n.id);
  if (roots.length === 0) roots = nodes.filter(n => !targets.has(n.id)).map(n => n.id);
  if (roots.length === 0) roots = [nodes[0].id];

  // BFS depth; unreachable nodes land in a trailing column.
  const depth = new Map<string, number>();
  const queue: string[] = [...roots];
  roots.forEach(id => depth.set(id, 0));
  while (queue.length) {
    const id = queue.shift()!;
    const d = depth.get(id)!;
    for (const e of edges) {
      if (e.fromId !== id || e.toId === id) continue;
      if (!depth.has(e.toId)) {
        depth.set(e.toId, d + 1);
        queue.push(e.toId);
      }
    }
  }
  const maxDepth = Math.max(0, ...depth.values());
  for (const n of nodes) if (!depth.has(n.id)) depth.set(n.id, maxDepth + 1);

  // Group into columns, preserving each node's current vertical order.
  const columns = new Map<number, string[]>();
  for (const n of nodes) {
    const d = depth.get(n.id)!;
    const col = columns.get(d) ?? [];
    col.push(n.id);
    columns.set(d, col);
  }
  for (const col of columns.values()) {
    col.sort((a, b) => byId.get(a)!.y - byId.get(b)!.y);
  }

  // Vertical extent of the tallest column sets the centre line.
  const colHeights = [...columns.entries()].map(([d, ids]) => [
    d,
    ids.reduce((sum, id) => sum + byId.get(id)!.h, 0) + ROW_GAP * (ids.length - 1),
  ] as const);
  const tallest = Math.max(...colHeights.map(([, h]) => h));
  const centreY = ORIGIN_Y + tallest / 2;

  const pos = new Map<string, { x: number; y: number }>();
  let x = ORIGIN_X;
  for (const d of [...columns.keys()].sort((a, b) => a - b)) {
    const ids = columns.get(d)!;
    const colW = Math.max(...ids.map(id => byId.get(id)!.w));
    const colH = colHeights.find(([cd]) => cd === d)![1];
    let y = centreY - colH / 2;
    for (const id of ids) {
      const n = byId.get(id)!;
      pos.set(id, { x: x + (colW - n.w) / 2, y });   // centre within the column
      y += n.h + ROW_GAP;
    }
    x += colW + COL_GAP;
  }
  return pos;
}

interface Box { id: string; x: number; y: number; w: number; h: number }

/**
 * The placement function for aligning or distributing `sel` (two or more
 * boxes) by `mode`: apply it to every state and note, it leaves the others alone.
 */
export function alignPlacer(sel: Box[], mode: AlignMode): <T extends Box>(n: T) => T {
  const ids = new Set(sel.map(n => n.id));
  const x0 = Math.min(...sel.map(n => n.x));
  const x1 = Math.max(...sel.map(n => n.x + n.w));
  const y0 = Math.min(...sel.map(n => n.y));
  const y1 = Math.max(...sel.map(n => n.y + n.h));
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;

  // Distribution needs even gaps between sorted edges, so precompute.
  const spread = new Map<string, { x?: number; y?: number }>();
  if (mode === 'dist-h' || mode === 'dist-v') {
    const horizontal = mode === 'dist-h';
    const sorted = [...sel].sort((a, b) => horizontal ? a.x - b.x : a.y - b.y);
    const total = horizontal ? x1 - x0 : y1 - y0;
    const used = sorted.reduce((sum, n) => sum + (horizontal ? n.w : n.h), 0);
    // When the states do not fit inside their current extent the even gap
    // comes out negative, which would overlap and hide them. Clamp to a
    // minimum and let the extent grow instead.
    const MIN_GAP = 16;
    const gap = Math.max((total - used) / (sorted.length - 1), MIN_GAP);
    let cursor = horizontal ? x0 : y0;
    for (const n of sorted) {
      spread.set(n.id, horizontal ? { x: cursor } : { y: cursor });
      cursor += (horizontal ? n.w : n.h) + gap;
    }
  }

  return <T extends Box>(n: T): T => {
    if (!ids.has(n.id)) return n;
    switch (mode) {
      case 'left':     return { ...n, x: x0 };
      case 'right':    return { ...n, x: x1 - n.w };
      case 'center-h': return { ...n, x: cx - n.w / 2 };
      case 'top':      return { ...n, y: y0 };
      case 'bottom':   return { ...n, y: y1 - n.h };
      case 'middle':   return { ...n, y: cy - n.h / 2 };
      case 'dist-h':   return { ...n, x: spread.get(n.id)?.x ?? n.x };
      case 'dist-v':   return { ...n, y: spread.get(n.id)?.y ?? n.y };
    }
  };
}
