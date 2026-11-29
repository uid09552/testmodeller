import { component, flow } from '../testing/fixtures';
import {
  draggedNodes, draggedZone, fittedZoneLayout, nudgedLayout, patchedEdge, resizedZone, shapedLayout,
  styledLayout, unstyledLayout,
} from './diagram-edit';
import {
  canvasEdge, canvasNode, centreOf, fittedView, labelWidth, shapeFor, viewCentredOn, zoomedView,
} from './diagram-geometry';
import { DiagramLayout, emptyLayout } from './diagram-layout';

function layout(): DiagramLayout {
  return {
    ...emptyLayout(),
    nodes: {
      a: { x: 0, y: 0, w: 100, h: 50 },
      b: { x: 300, y: 0, w: 100, h: 50 },
      c: { x: 700, y: 400, w: 100, h: 50 },
    },
    zones: { z: { x: -20, y: -20, w: 200, h: 120 } },
  };
}

describe('diagram-edit', () => {
  it('styles and unstyles the selected elements only', () => {
    const sel = [{ kind: 'node', id: 'a' }, { kind: 'edge', id: 'f' }, { kind: 'zone', id: 'z' }] as const;
    const styled = styledLayout(layout(), [...sel], { key: 'stroke', value: '#ff0000' });
    expect(styled.nodes['a'].style).toEqual({ stroke: '#ff0000' });
    expect(styled.nodes['b'].style).toBeUndefined();
    expect(styled.edges['f'].style).toEqual({ stroke: '#ff0000' });
    expect(styled.zones['z'].style).toEqual({ stroke: '#ff0000' });
    const cleared = styledLayout(styled, [...sel], { key: 'stroke', value: null });
    expect(cleared.nodes['a'].style).toBeUndefined();
    expect(unstyledLayout(styled, [...sel]).nodes['a'].style).toBeUndefined();
  });

  it('never changes the layout it was given', () => {
    const l = layout();
    styledLayout(l, [{ kind: 'node', id: 'a' }], { key: 'bold', value: true });
    shapedLayout(l, 'a', 'hexagon');
    expect(l.nodes['a']).toEqual({ x: 0, y: 0, w: 100, h: 50 });
  });

  it('sets a shape, clears it, and refuses a component without a box', () => {
    expect(shapedLayout(layout(), 'a', 'hexagon')!.nodes['a'].shape).toBe('hexagon');
    expect(shapedLayout(shapedLayout(layout(), 'a', 'hexagon')!, 'a', null)!.nodes['a'].shape).toBeUndefined();
    expect(shapedLayout(layout(), 'missing', 'rect')).toBeNull();
  });

  it('merges a patch into a flow and nudges a component', () => {
    const p = patchedEdge(patchedEdge(layout(), 'f', { curve: 20 }), 'f', { routing: 'orthogonal' });
    expect(p.edges['f']).toEqual({ curve: 20, routing: 'orthogonal' });
    expect(nudgedLayout(layout(), 'a', 8, -8).nodes['a']).toMatchObject({ x: 8, y: -8 });
  });

  it('fits a zone around its members, or reports it has none', () => {
    const l = layout();
    const fitted = fittedZoneLayout(l, 'z', [l.nodes['a'], l.nodes['b']])!;
    expect(fitted.zones['z'].x).toBeLessThan(0);
    expect(fitted.zones['z'].w).toBeGreaterThan(400);
    expect(fittedZoneLayout(l, 'z', [])).toBeNull();
  });

  it('drags every selected component together, snapping unless free', () => {
    const l = layout();
    const free = draggedNodes(l, 'a', ['a', 'b'], { dx: 0, dy: 0 }, { x: 13, y: 7 }, true, 1);
    expect(free.nodes['a']).toMatchObject({ x: 13, y: 7 });
    expect(free.nodes['b']).toMatchObject({ x: 313, y: 7 });
    expect(free.nodes['c']).toMatchObject({ x: 700, y: 400 });
    const alone = draggedNodes(l, 'c', ['a'], { dx: 0, dy: 0 }, { x: 650, y: 380 }, true, 1);
    expect(alone.nodes['c']).toMatchObject({ x: 650, y: 380 });
    expect(alone.nodes['a']).toMatchObject({ x: 0, y: 0 });
  });

  it('drags a zone with its components and resizes it within minimums', () => {
    const moved = draggedZone(layout(), 'z', ['a'], 10, 5);
    expect(moved.zones['z']).toMatchObject({ x: -10, y: -15 });
    expect(moved.nodes['a']).toMatchObject({ x: 10, y: 5 });
    expect(moved.nodes['b']).toMatchObject({ x: 300, y: 0 });
    const l = layout();
    expect(resizedZone(l, 'z', l.zones['z'], 60, 40).zones['z']).toMatchObject({ w: 260, h: 160 });
    expect(resizedZone(l, 'z', l.zones['z'], -500, -500).zones['z']).toMatchObject({ w: 120, h: 80 });
  });
});

describe('diagram-geometry', () => {
  it('draws data stores as cylinders, outside actors as boxes, the rest as rectangles', () => {
    expect(shapeFor('relational-database')).toBe('cylinder');
    expect(shapeFor('human-user')).toBe('box');
    expect(shapeFor('service')).toBe('rect');
  });

  it('turns a component into the editor node, with a box drawn as a rectangle', () => {
    const l = { ...layout(), nodes: { u: { x: 5, y: 6, w: 100, h: 50 } } };
    const n = canvasNode(component('u', 'User', { type: 'human-user' }), l);
    expect([n.id, n.label, n.shape, n.x, n.y]).toEqual(['u', 'User', 'rect', 5, 6]);
  });

  it('joins a flow without stored dots on the facing sides', () => {
    const l = layout();
    const a = canvasNode(component('a', 'A'), l), b = canvasNode(component('b', 'B'), l);
    const e = canvasEdge(flow('f', 'a', 'b'), a, b, {});
    expect([e.fromAnchor, e.toAnchor]).toEqual(['right', 'left']);
    expect(canvasEdge(flow('f', 'a', 'b'), a, b, { fromAnchor: 'top' }).fromAnchor).toBe('top');
    expect(centreOf({ x: 0, y: 0, w: 10, h: 20 })).toEqual({ x: 5, y: 10 });
    expect(labelWidth('abc')).toBe(31);
  });

  it('zooms about a point within limits, and centres a point', () => {
    const size = { w: 800, h: 600 };
    const v = { zoom: 1, panX: 0, panY: 0 };
    const z = zoomedView(v, 2, size, { x: 100, y: 100 });
    expect(z).toEqual({ zoom: 2, panX: -100, panY: -100 });
    expect(zoomedView(v, 1000, size).zoom).toBeLessThan(10);
    expect(viewCentredOn(v, { x: 100, y: 50 }, size)).toEqual({ zoom: 1, panX: 300, panY: 250 });
  });

  it('fits boxes into a view, or nothing without room', () => {
    expect(fittedView([], { w: 800, h: 600 })).toBeNull();
    expect(fittedView([{ x: 0, y: 0, w: 100, h: 100 }], { w: 0, h: 0 })).toBeNull();
    expect(fittedView([{ x: 0, y: 0, w: 100, h: 100 }], { w: 800, h: 600 })?.zoom).toBeGreaterThan(0);
  });
});
