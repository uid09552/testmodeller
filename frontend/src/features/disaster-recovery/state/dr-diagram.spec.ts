import { DrItem } from '../../../core/api/dr-api';
import {
  buildDiagram, edgeEnds, edgePath, extent, externalKey, nodeAt, NODE_H, NODE_W, snap,
} from './dr-diagram';

const item = (id: string, data: Record<string, unknown>): DrItem => ({
  id, kind: 'x', version: 1, data, createdAt: '', updatedAt: '',
});

describe('dr-diagram', () => {
  const elements = [item('db', { name: 'db', rtoMinutes: 30 }), item('app', { name: 'app' }), item('web', { name: 'web' })];
  const deps = [
    item('d1', { elementId: 'app', targetElementId: 'db', criticality: 'critical' }),
    item('d2', { elementId: 'web', targetElementId: 'app', criticality: 'degradable' }),
    item('d3', { elementId: 'web', targetName: ' Payment API ', kind: 'external_service' }),
    item('d4', { elementId: 'app', targetName: 'payment api', kind: 'external_service' }),
  ];

  it('puts foundations left and dependents right, and merges outside nodes by name', () => {
    const g = buildDiagram(elements, deps, {});
    const at = (k: string) => g.nodes.find(n => n.key === k)!;
    expect(at('db').x).toBeLessThan(at('app').x);
    expect(at('app').x).toBeLessThan(at('web').x);
    expect(g.nodes.filter(n => n.type === 'external')).toHaveLength(1);
    expect(at(externalKey('Payment API')).label).toBe('Payment API');
    expect(g.edges).toHaveLength(4);
    expect(g.edges.find(e => e.id === 'd2')!.criticality).toBe('degradable');
    expect(at('db').sub).toBe('RTO 30 min, RPO –');
  });

  it('prefers saved positions and skips dangling or self dependencies', () => {
    const g = buildDiagram(elements, [
      ...deps, item('x', { elementId: 'gone', targetName: 'n' }), item('y', { elementId: 'db', targetElementId: 'db' }),
      item('z', { elementId: 'db', targetElementId: 'missing' }),
    ], { db: { x: 400, y: 200 } });
    expect(g.nodes.find(n => n.key === 'db')).toMatchObject({ x: 400, y: 200 });
    expect(g.edges.map(e => e.id)).toEqual(['d1', 'd2', 'd3', 'd4']);
  });

  it('survives a dependency circle', () => {
    const g = buildDiagram(
      [item('a', { name: 'a' }), item('b', { name: 'b' })],
      [item('1', { elementId: 'a', targetElementId: 'b' }), item('2', { elementId: 'b', targetElementId: 'a' })], {});
    expect(g.nodes).toHaveLength(2);
  });

  it('snaps to the grid and stays in range', () => {
    expect(snap(13)).toBe(16);
    expect(snap(-50)).toBe(0);
    expect(snap(99999)).toBe(20000);
  });

  it('joins facing sides and finds the node under a point', () => {
    const left = { x: 0, y: 0 };
    const right = { x: 500, y: 100 };
    expect(edgeEnds(right, left).a.x).toBe(500);
    expect(edgeEnds(right, left).b.x).toBe(NODE_W);
    expect(edgeEnds(left, right).a.x).toBe(NODE_W);
    expect(edgePath(left, right)).toMatch(/^M \d+ \d+ C /);
    const g = buildDiagram(elements, [], {});
    const n = g.nodes[0];
    expect(nodeAt(g.nodes, { x: n.x + 5, y: n.y + NODE_H - 1 })?.key).toBe(n.key);
    expect(nodeAt(g.nodes, { x: -10, y: -10 })).toBeNull();
    expect(extent(g.nodes).width).toBeGreaterThanOrEqual(960);
  });
});
