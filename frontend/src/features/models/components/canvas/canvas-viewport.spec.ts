import { TestBed } from '@angular/core/testing';
import { ModelEditorStore } from '../../state/model-editor.store';
import { CanvasViewport } from './canvas-viewport';

describe('CanvasViewport', () => {
  let store: ModelEditorStore;
  let svg: SVGSVGElement;
  let changes: number;
  let vp: CanvasViewport;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [ModelEditorStore] });
    store = TestBed.inject(ModelEditorStore);
    svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue(
      { left: 10, top: 20, width: 800, height: 600, right: 810, bottom: 620, x: 10, y: 20, toJSON: () => ({}) });
    changes = 0;
    vp = new CanvasViewport(store, { svg: () => svg, changed: () => changes++ });
  });

  it('starts at the default corner and resets there', () => {
    expect(vp.current()).toEqual({ zoom: 1, panX: 40, panY: 40 });
    vp.zoomIn(); vp.panX.set(5);
    vp.resetView();
    expect(vp.current()).toEqual({ zoom: 1, panX: 40, panY: 40 });
    expect(vp.transform()).toBe('translate(40 40) scale(1)');
  });

  it('zooms in and out within 0.3 and 3', () => {
    for (let i = 0; i < 40; i++) vp.zoomIn();
    expect(vp.zoom()).toBe(3);
    for (let i = 0; i < 40; i++) vp.zoomOut();
    expect(vp.zoom()).toBeCloseTo(0.3);
  });

  it('maps a mouse position to canvas coordinates through zoom and pan', () => {
    vp.zoom.set(2);
    const p = vp.toCanvas({ clientX: 150, clientY: 160 } as MouseEvent);
    expect(p).toEqual({ x: (150 - 10 - 40) / 2, y: (160 - 20 - 40) / 2 });
  });

  it('zooms with the wheel about the cursor, keeping the point under it', () => {
    const e = { clientX: 110, clientY: 120, deltaY: -1, preventDefault: vi.fn() } as unknown as WheelEvent;
    vp.wheel(e);
    expect(e.preventDefault).toHaveBeenCalled();
    expect(vp.zoom()).toBeCloseTo(1.1);
    const under = vp.toCanvas({ clientX: 110, clientY: 120 } as MouseEvent);
    expect(under.x).toBeCloseTo((110 - 10 - 40), 5);
    expect(under.y).toBeCloseTo((120 - 20 - 40), 5);
  });

  it('centres and fits the diagram, and tells the canvas to redraw', () => {
    store.addNode('regular', 1000, 1000);
    vp.measure(svg);
    expect(vp.canvasSize()).toEqual({ w: 800, h: 600 });
    vp.centerView();
    expect(changes).toBe(1);
    const n = store.nodes()[0];
    const mid = vp.toCanvas({ clientX: 10 + 400, clientY: 20 + 300 } as MouseEvent);
    expect(mid.x).toBeCloseTo(n.x + n.w / 2, 3);
    vp.zoomToFit();
    expect(changes).toBe(2);
  });

  it('shows an element that is off screen, and leaves one that is on screen', () => {
    const near = store.addNode('regular', 100, 100);
    const far = store.addNode('regular', 5000, 5000);
    vp.revealElement(near.id);
    expect(changes).toBe(0);
    vp.revealElement(far.id);
    expect(changes).toBe(1);
  });

  it('does nothing to fit an empty diagram, and resets when asked to centre one', () => {
    vp.panX.set(300);
    vp.zoomToFit();
    expect(vp.panX()).toBe(300);
    vp.centerView();
    expect(vp.panX()).toBe(40);
  });

  it('adds states at the middle of the visible area', () => {
    expect(vp.middle()).toEqual({ x: 360, y: 160 });
  });
});
