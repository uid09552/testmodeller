import { computed, signal } from '@angular/core';
import { CanvasNode, ModelEditorStore } from '../../state/model-editor.store';
import { boundsOf, Box, centreOn, fitTo, isVisible, View } from '../../state/viewport';
import { toCanvas } from './canvas-types';

/** What the viewport needs from the canvas that owns it. */
export interface ViewportHost {
  /** The drawing surface, once it exists. */
  svg(): SVGSVGElement | undefined;
  /** The view changed outside a template event: schedule a check. */
  changed(): void;
}

const DEFAULT_PAN = 40;

/**
 * Zoom and pan of the canvas, and everything that moves them: zoom buttons,
 * wheel, fit, centre, reveal an element, the minimap. Plain state plus maths,
 * so it can be read without the component.
 */
export class CanvasViewport {
  readonly panX = signal(DEFAULT_PAN);
  readonly panY = signal(DEFAULT_PAN);
  readonly zoom = signal(1);
  /** Size of the canvas on screen, kept current by a ResizeObserver. */
  readonly canvasSize = signal({ w: 0, h: 0 });
  readonly current = computed<View>(() => ({ zoom: this.zoom(), panX: this.panX(), panY: this.panY() }));

  constructor(private readonly store: ModelEditorStore, private readonly host: ViewportHost) {}

  transform(): string { return `translate(${this.panX()} ${this.panY()}) scale(${this.zoom()})`; }

  /** Canvas (SVG user-space) coordinates of a mouse event. */
  toCanvas(e: MouseEvent): { x: number; y: number } {
    return toCanvas(e, this.host.svg()!, this.zoom(), this.panX(), this.panY());
  }

  /** Reads the on-screen size of the drawing surface. */
  measure(svg: SVGSVGElement): void {
    const r = svg.getBoundingClientRect();
    this.canvasSize.set({ w: r.width, h: r.height });
  }

  /** The canvas point at the middle of the visible area, as the toolbar adds states there. */
  middle(): { x: number; y: number } {
    return { x: (400 - this.panX()) / this.zoom(), y: (200 - this.panY()) / this.zoom() };
  }

  zoomIn():    void { this.zoom.update(z => Math.min(z + 0.15, 3)); }
  zoomOut():   void { this.zoom.update(z => Math.max(z - 0.15, 0.3)); }
  resetView(): void { this.panX.set(DEFAULT_PAN); this.panY.set(DEFAULT_PAN); this.zoom.set(1); }

  /** Scroll to zoom, keeping the point under the cursor fixed. */
  wheel(e: WheelEvent): void {
    e.preventDefault();
    const rect = this.host.svg()!.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const factor = e.deltaY < 0 ? 1.1 : 0.9;
    const newZoom = Math.min(Math.max(this.zoom() * factor, 0.3), 3);
    const ratio = newZoom / this.zoom();
    this.panX.update(px => mx - (mx - px) * ratio);
    this.panY.update(py => my - (my - py) * ratio);
    this.zoom.set(newZoom);
  }

  /** Size of the canvas on screen; zero in tests and before layout. */
  private viewSize(): { w: number; h: number } {
    const r = this.host.svg()?.getBoundingClientRect();
    return { w: r?.width ?? 0, h: r?.height ?? 0 };
  }

  private applyView(v: View): void {
    this.zoom.set(v.zoom);
    this.panX.set(v.panX);
    this.panY.set(v.panY);
    this.host.changed();
  }

  /** Centres the view on a canvas point (from the minimap). */
  panToPoint(p: { x: number; y: number }): void {
    const { w, h } = this.canvasSize();
    if (!w) return;
    this.applyView(centreOn({ x: p.x, y: p.y, w: 0, h: 0 }, w, h, this.zoom()));
  }

  /**
   * Pans so the content sits in the middle of the viewport, leaving the zoom
   * alone. With nothing on the canvas there is nothing to centre, so the view
   * goes back to its default corner.
   */
  centerView(): void {
    const box = boundsOf(this.store.nodes());
    const { w, h } = this.viewSize();
    if (!box || w === 0) { this.resetView(); return; }
    this.applyView(centreOn(box, w, h, this.zoom()));
  }

  /** Zooms and pans so the whole model fills the view (Shift+1). */
  zoomToFit(): void {
    const box = boundsOf(this.store.nodes());
    const { w, h } = this.viewSize();
    if (!box || w === 0) return;
    this.applyView(fitTo(box, w, h));
  }

  /** Zooms and pans so the selected states fill the view (Shift+2). */
  zoomToSelection(): void {
    const boxes = this.store.selection()
      .map(s => this.elementBox(s.id))
      .filter((b): b is Box => !!b);
    const box = boundsOf(boxes);
    const { w, h } = this.viewSize();
    if (!box || w === 0) return;
    this.applyView(fitTo(box, w, h));
  }

  /**
   * Pans, without touching zoom, so the state or transition `id` is on screen.
   * An element already in view is left where it is.
   */
  revealElement(id: string): void {
    // A state inside a collapsed group is shown by expanding the group.
    this.store.expandToShow(id);
    const e = this.store.edgeById(id);
    if (e) { this.store.expandToShow(e.fromId); this.store.expandToShow(e.toId); }
    const box = this.elementBox(id);
    const { w, h } = this.viewSize();
    if (!box || w === 0) return;
    const view = this.current();
    if (isVisible(box, view, w, h)) return;
    this.applyView(centreOn(box, w, h, view.zoom));
  }

  /** Canvas-space bounds of a state, or of the two states a transition joins. */
  private elementBox(id: string): Box | null {
    const node = this.store.nodeById(id);
    const rects = node ? [node] : (() => {
      const e = this.store.edgeById(id);
      const ends = e ? [this.store.nodeById(e.fromId), this.store.nodeById(e.toId)] : [];
      return ends.filter((n): n is CanvasNode => !!n);
    })();
    if (rects.length === 0) return null;
    const x0 = Math.min(...rects.map(n => n.x));
    const y0 = Math.min(...rects.map(n => n.y));
    return {
      x: x0, y: y0,
      w: Math.max(...rects.map(n => n.x + n.w)) - x0,
      h: Math.max(...rects.map(n => n.y + n.h)) - y0,
    };
  }
}
