import { alignPlacer, layeredPositions } from './editor-layout';
import { pathHighlightOf, searchElements } from './editor-search';
import { validateModel } from './editor-validation';
import { idsInRect, membersOf, resizeRect, wrapRect } from './group-geometry';
import { CanvasEdge, CanvasGroup, CanvasNode, GROUP_LABEL_H, GROUP_MIN_H, GROUP_MIN_W, GROUP_PAD } from './editor-types';
import type { StateTest } from './test-case';

function node(id: string, over: Partial<CanvasNode> = {}): CanvasNode {
  return { id, label: id, kind: 'regular', x: 0, y: 0, w: 100, h: 40, tests: [], shape: 'rect', ...over };
}
function edge(id: string, fromId: string, toId: string, over: Partial<CanvasEdge> = {}): CanvasEdge {
  return { id, fromId, toId, label: id, curve: 0, ...over };
}
function test(id: string, over: Partial<StateTest> = {}): StateTest {
  return {
    id, seq: 1, name: id, category: 'feature', polarity: 'positive', given: '', when: '', then: '', ...over,
  };
}

describe('validateModel', () => {
  it('reports a missing initial state', () => {
    const codes = validateModel([node('a')], [], {}).map(i => i.code);
    expect(codes).toContain('NO_INITIAL_STATE');
  });

  it('reports a second initial state on that state', () => {
    const issues = validateModel(
      [node('a', { kind: 'initial' }), node('b', { kind: 'initial' })], [], {});
    expect(issues.find(i => i.code === 'MULTIPLE_INITIAL_STATES')?.elementId).toBe('b');
  });

  it('finds dead ends and unreachable states, but not final states', () => {
    const nodes = [node('s', { kind: 'initial' }), node('m'), node('f', { kind: 'final' }), node('lost')];
    const issues = validateModel(nodes, [edge('e1', 's', 'm'), edge('e2', 'm', 'f')], {});
    expect(issues.filter(i => i.code === 'DEAD_END').map(i => i.elementId)).toEqual(['lost']);
    expect(issues.filter(i => i.code === 'UNREACHABLE_STATE').map(i => i.elementId)).toEqual(['lost']);
  });

  it('flags transitions with an unknown end as errors', () => {
    const issues = validateModel([node('s', { kind: 'initial' })], [edge('e', 's', 'ghost')], {});
    const bad = issues.find(i => i.code === 'UNKNOWN_STATE');
    expect(bad?.severity).toBe('error');
    expect(bad?.elementId).toBe('e');
  });

  it('turns stale test reasons into warnings on the owning state', () => {
    const nodes = [node('s', { kind: 'initial', tests: [test('t1', { name: 'Login' })] })];
    const issues = validateModel(nodes, [], { t1: [{ code: 'X', message: 'state removed' } as never] });
    const stale = issues.find(i => i.code === 'STALE_TEST');
    expect(stale?.elementId).toBe('s');
    expect(stale?.message).toBe('Test "Login" is stale: state removed.');
  });
});

describe('layeredPositions', () => {
  it('puts each step one column right of the previous and centres columns', () => {
    const nodes = [node('s', { kind: 'initial' }), node('a'), node('b')];
    const pos = layeredPositions(nodes, [edge('1', 's', 'a'), edge('2', 's', 'b')]);
    expect(pos.get('s')!.x).toBe(80);
    expect(pos.get('a')!.x).toBe(pos.get('b')!.x);
    expect(pos.get('a')!.x).toBeGreaterThan(pos.get('s')!.x + 100);
    expect(pos.get('a')!.y).toBeLessThan(pos.get('b')!.y);
  });

  it('sends unreachable states to a trailing column', () => {
    const nodes = [node('s', { kind: 'initial' }), node('a'), node('lost')];
    const pos = layeredPositions(nodes, [edge('1', 's', 'a')]);
    expect(pos.get('lost')!.x).toBeGreaterThan(pos.get('a')!.x);
  });
});

describe('alignPlacer', () => {
  const boxes = [
    { id: 'a', x: 0, y: 0, w: 10, h: 10 },
    { id: 'b', x: 50, y: 30, w: 20, h: 10 },
    { id: 'c', x: 200, y: 90, w: 10, h: 10 },
  ];
  it('aligns left, right and middle against the extent', () => {
    expect(boxes.map(alignPlacer(boxes, 'left')).map(b => b.x)).toEqual([0, 0, 0]);
    expect(boxes.map(alignPlacer(boxes, 'right')).map(b => b.x)).toEqual([200, 190, 200]);
    expect(boxes.map(alignPlacer(boxes, 'middle')).map(b => b.y)).toEqual([45, 45, 45]);
  });
  it('distributes evenly and never closer than the minimum gap', () => {
    const out = boxes.map(alignPlacer(boxes, 'dist-h'));
    expect(out.map(b => b.x)).toEqual([0, 95, 200]);
    const tight = [{ id: 'a', x: 0, y: 0, w: 50, h: 5 }, { id: 'b', x: 10, y: 0, w: 50, h: 5 }];
    const [first, second] = tight.map(alignPlacer(tight, 'dist-h'));
    expect(second.x - (first.x + first.w)).toBe(16);
  });
  it('leaves boxes outside the selection alone', () => {
    const other = { id: 'z', x: 5, y: 5, w: 1, h: 1 };
    expect(alignPlacer(boxes, 'left')(other)).toBe(other);
  });
});

describe('group geometry', () => {
  it('wraps members with padding and room for the label', () => {
    const r = wrapRect([node('a', { x: 100, y: 100, w: 200, h: 100 })]);
    expect(r).toEqual({
      x: 100 - GROUP_PAD, y: 100 - GROUP_PAD - GROUP_LABEL_H,
      w: 200 + GROUP_PAD * 2, h: 100 + GROUP_PAD * 2 + GROUP_LABEL_H,
    });
    const tiny = wrapRect([node('b', { w: 10, h: 10 })]);
    expect([tiny.w, tiny.h]).toEqual([GROUP_MIN_W, GROUP_MIN_H]);
  });

  it('takes members by centre, or from the snapshot while collapsed', () => {
    const g: CanvasGroup = { id: 'g', label: 'G', color: '#000', opacity: 0.1, x: 0, y: 0, w: 100, h: 100 };
    const nodes = [node('in', { x: 10, y: 10, w: 20, h: 20 }), node('out', { x: 500, y: 500 })];
    expect(membersOf(g, nodes).map(n => n.id)).toEqual(['in']);
    expect(membersOf({ ...g, collapsed: true, members: ['out'] }, nodes).map(n => n.id)).toEqual(['out']);
  });

  it('resizes from any edge, clamped and never inverted', () => {
    const orig = { x: 0, y: 0, w: 200, h: 200 };
    expect(resizeRect(orig, 'se', 50, 20, 120, 100)).toEqual({ x: 0, y: 0, w: 250, h: 220 });
    expect(resizeRect(orig, 'w', 500, 0, 120, 100)).toEqual({ x: 80, y: 0, w: 120, h: 200 });
    expect(resizeRect(orig, 'n', 0, 500, 120, 100)).toEqual({ x: 0, y: 100, w: 200, h: 100 });
  });

  it('finds boxes touching a marquee given in any corner order', () => {
    const items = [{ id: 'a', x: 0, y: 0, w: 10, h: 10 }, { id: 'b', x: 100, y: 100, w: 10, h: 10 }];
    expect(idsInRect(items, 5, 5, -5, -5)).toEqual(['a']);
    expect(idsInRect(items, 11, 11, 99, 99)).toEqual([]);
  });
});

describe('searchElements and pathHighlightOf', () => {
  it('lists states before transitions, each in reading order', () => {
    const nodes = [node('Login', { x: 200 }), node('Login page', { x: 0 })];
    const hits = searchElements(nodes, [edge('e', 'Login page', 'Login', { label: 'submit login' })], 'login');
    expect(hits.map(h => h.id)).toEqual(['Login page', 'Login', 'e']);
    expect(hits[2].detail).toBe('Login page → Login');
    expect(searchElements(nodes, [], '  ')).toEqual([]);
  });

  it('matches a transition by its guard', () => {
    const hits = searchElements([node('a'), node('b')], [edge('e', 'a', 'b', { guard: 'balance > 0' })], 'BALANCE');
    expect(hits.map(h => h.id)).toEqual(['e']);
  });

  it('numbers the steps and starts at step 1', () => {
    const host = node('a');
    const t = test('t', { path: [
      { targetId: 'a', kind: 'state', stepOrder: 2 }, { targetId: 'e', kind: 'transition', stepOrder: 1 },
      { targetId: 'a', kind: 'state', stepOrder: 4 },
    ] });
    const { highlight, firstId } = pathHighlightOf(host, t);
    expect(firstId).toBe('e');
    expect(highlight.count).toBe(4);
    expect(highlight.steps.get('a')).toEqual([2, 4]);
  });

  it('falls back to the host state for a test with no stored path', () => {
    const { highlight, firstId } = pathHighlightOf(node('a'), test('t'));
    expect(firstId).toBe('a');
    expect([...highlight.steps.keys()]).toEqual(['a']);
  });
});
