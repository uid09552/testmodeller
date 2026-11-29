import { DrItem } from '../../../core/api/dr-api';
import { itemName } from './dr-config';

export const NODE_W = 184;
export const NODE_H = 60;
const COL_GAP = 96;
const ROW_GAP = 28;
const PAD = 24;
export const GRID = 8;
export const MAX_COORD = 20000;

export interface Point {
  x: number;
  y: number;
}

export interface DiagramNode extends Point {
  /** An element id, or `ext:<name>` for an outside dependency (the layout key). */
  key: string;
  type: 'element' | 'external';
  label: string;
  /** Second line: RTO/RPO of an element, or the kind of an outside dependency. */
  sub: string;
}

export interface DiagramEdge {
  /** The dependency item. */
  id: string;
  /** Dependent node key. */
  from: string;
  /** Node key it depends on. */
  to: string;
  criticality: 'critical' | 'degradable' | 'optional';
}

export interface Diagram {
  nodes: DiagramNode[];
  edges: DiagramEdge[];
}

/** Layout key of an outside dependency: the same name always means the same node. */
export function externalKey(name: string): string {
  return `ext:${name.trim().toLowerCase()}`;
}

/** Snaps a coordinate to the grid and keeps it inside the allowed area. */
export function snap(v: number): number {
  return Math.min(MAX_COORD, Math.max(0, Math.round(v / GRID) * GRID));
}

const mins = (v: unknown): string => (typeof v === 'number' ? `${v} min` : '–');

/**
 * Nodes and edges of an IT service. A node without a saved position is placed in a column by
 * how many things it rests on: foundations on the left, what depends on them to the right.
 */
export function buildDiagram(
  elements: DrItem[], dependencies: DrItem[], positions: Record<string, Point>,
): Diagram {
  const nodes = new Map<string, DiagramNode>();
  for (const e of elements) {
    nodes.set(e.id, {
      key: e.id, type: 'element', label: itemName(e.data),
      sub: `RTO ${mins(e.data['rtoMinutes'])}, RPO ${mins(e.data['rpoMinutes'])}`, x: 0, y: 0,
    });
  }
  const edges: DiagramEdge[] = [];
  for (const d of dependencies) {
    const from = String(d.data['elementId'] ?? '');
    if (!nodes.has(from)) continue;
    let to: string;
    const target = d.data['targetElementId'];
    if (typeof target === 'string' && target) {
      if (!nodes.has(target)) continue;
      to = target;
    } else {
      const name = String(d.data['targetName'] ?? '').trim();
      if (!name) continue;
      to = externalKey(name);
      if (!nodes.has(to)) {
        nodes.set(to, {
          key: to, type: 'external', label: name,
          sub: String(d.data['kind'] ?? 'external').replaceAll('_', ' '), x: 0, y: 0,
        });
      }
    }
    if (from === to) continue;
    const c = d.data['criticality'];
    edges.push({
      id: d.id, from, to,
      criticality: c === 'degradable' || c === 'optional' ? c : 'critical',
    });
  }

  const out = new Map<string, string[]>();
  for (const e of edges) out.set(e.from, [...(out.get(e.from) ?? []), e.to]);
  const depth = new Map<string, number>();
  const visiting = new Set<string>();
  const depthOf = (k: string): number => {
    const known = depth.get(k);
    if (known !== undefined) return known;
    if (visiting.has(k)) return 0; // a circle: the analysis reports it
    visiting.add(k);
    const d = Math.max(-1, ...(out.get(k) ?? []).map(depthOf)) + 1;
    visiting.delete(k);
    depth.set(k, d);
    return d;
  };
  const rows = new Map<number, number>();
  for (const n of nodes.values()) {
    const col = depthOf(n.key);
    const row = rows.get(col) ?? 0;
    rows.set(col, row + 1);
    const saved = positions[n.key];
    n.x = saved ? saved.x : PAD + col * (NODE_W + COL_GAP);
    n.y = saved ? saved.y : PAD + row * (NODE_H + ROW_GAP);
  }
  return { nodes: [...nodes.values()], edges };
}

/** Where an edge leaves the dependent node and arrives at its target: facing sides. */
export function edgeEnds(from: Point, to: Point): { a: Point; b: Point; dir: 1 | -1 } {
  if (to.x + NODE_W + COL_GAP / 2 <= from.x) {
    return { a: { x: from.x, y: from.y + NODE_H / 2 }, b: { x: to.x + NODE_W, y: to.y + NODE_H / 2 }, dir: -1 };
  }
  return { a: { x: from.x + NODE_W, y: from.y + NODE_H / 2 }, b: { x: to.x, y: to.y + NODE_H / 2 }, dir: 1 };
}

/** SVG path of an edge: a cubic curve leaving and arriving horizontally. */
export function edgePath(from: Point, to: Point): string {
  const { a, b, dir } = edgeEnds(from, to);
  const k = Math.max(40, Math.abs(b.x - a.x) / 2);
  return `M ${a.x} ${a.y} C ${a.x + dir * k} ${a.y}, ${b.x - dir * k} ${b.y}, ${b.x} ${b.y}`;
}

/** The middle of an edge, for its label. */
export function edgeMid(from: Point, to: Point): Point {
  const { a, b } = edgeEnds(from, to);
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

/** The node under a point, if any. */
export function nodeAt(nodes: DiagramNode[], p: Point): DiagramNode | null {
  return nodes.find(n => p.x >= n.x && p.x <= n.x + NODE_W && p.y >= n.y && p.y <= n.y + NODE_H) ?? null;
}

/** Size of the drawing area: all nodes plus room to grow. */
export function extent(nodes: DiagramNode[]): { width: number; height: number } {
  const w = Math.max(0, ...nodes.map(n => n.x + NODE_W));
  const h = Math.max(0, ...nodes.map(n => n.y + NODE_H));
  return { width: Math.max(960, w + 160), height: Math.max(520, h + 120) };
}
