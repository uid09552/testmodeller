/** Finding states and transitions by text, and the highlight of a test's path. Pure. */
import { singleLine } from './node-fit';
import type { CanvasEdge, CanvasNode, SearchHit } from './editor-types';
import type { PathHighlight, StateTest } from './test-case';

/**
 * States by name and transitions by event or guard, case-insensitively:
 * states first, each kind in reading order.
 */
export function searchElements(nodes: CanvasNode[], edges: CanvasEdge[], query: string): SearchHit[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const byPos = <T extends { y: number; x: number }>(a: T, b: T) =>
    Math.round(a.y / 40) - Math.round(b.y / 40) || a.x - b.x;
  const byId = (id: string) => nodes.find(n => n.id === id);
  const states = nodes
    .filter(n => singleLine(n.label).toLowerCase().includes(q))
    .sort(byPos)
    .map(n => ({ id: n.id, type: 'node' as const, label: singleLine(n.label) }));
  const pos = (id: string) => byId(id) ?? { x: 0, y: 0 };
  const found = edges
    .filter(e => e.label.toLowerCase().includes(q) || (e.guard ?? '').toLowerCase().includes(q))
    .sort((a, b) => byPos(pos(a.fromId), pos(b.fromId)))
    .map(e => ({
      id: e.id, type: 'edge' as const, label: e.label,
      detail: `${singleLine(byId(e.fromId)?.label ?? '?')} → ${singleLine(byId(e.toId)?.label ?? '?')}`,
    }));
  return [...states, ...found];
}

/**
 * Where `test` (sitting on `host`) goes: its assigned states and transitions
 * with their step numbers, and the element to bring into view first. A test the
 * database has not seen yet only has the state it sits on.
 */
export function pathHighlightOf(
  host: CanvasNode, test: StateTest,
): { highlight: PathHighlight; firstId: string } {
  const path = test.path?.length ? test.path : [{ targetId: host.id, kind: 'state' as const }];
  const steps = new Map<string, number[]>();
  for (const p of path) {
    const list = steps.get(p.targetId) ?? [];
    if (p.stepOrder !== undefined && !list.includes(p.stepOrder)) list.push(p.stepOrder);
    steps.set(p.targetId, list.sort((a, b) => a - b));
  }
  const count = Math.max(0, ...path.map(p => p.stepOrder ?? 0));
  const first = path.find(p => p.stepOrder === 1) ?? path[0];
  return { highlight: { testId: test.id, name: test.name, steps, count }, firstId: first.targetId };
}
