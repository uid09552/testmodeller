/** Rectangle maths for groups and annotations. Pure. */
import {
  CanvasGroup, CanvasNode, GROUP_LABEL_H, GROUP_MIN_H, GROUP_MIN_W, GROUP_PAD, ResizeHandle,
} from './editor-types';

export interface Rect { x: number; y: number; w: number; h: number }

/** The panel rectangle that wraps `members` with padding and room for the label. */
export function wrapRect(members: CanvasNode[]): Rect {
  const x0 = Math.min(...members.map(n => n.x));
  const y0 = Math.min(...members.map(n => n.y));
  const x1 = Math.max(...members.map(n => n.x + n.w));
  const y1 = Math.max(...members.map(n => n.y + n.h));
  return {
    x: x0 - GROUP_PAD,
    y: y0 - GROUP_PAD - GROUP_LABEL_H,
    w: Math.max((x1 - x0) + GROUP_PAD * 2, GROUP_MIN_W),
    h: Math.max((y1 - y0) + GROUP_PAD * 2 + GROUP_LABEL_H, GROUP_MIN_H),
  };
}

/** States whose centre lies inside the group's rectangle (or its snapshot while collapsed). */
export function membersOf(g: CanvasGroup, nodes: CanvasNode[]): CanvasNode[] {
  if (g.collapsed && g.members) {
    const ids = new Set(g.members);
    return nodes.filter(n => ids.has(n.id));
  }
  return nodes.filter(n => {
    const cx = n.x + n.w / 2;
    const cy = n.y + n.h / 2;
    return cx >= g.x && cx <= g.x + g.w && cy >= g.y && cy <= g.y + g.h;
  });
}

/** `orig` resized by dragging `handle` by (dx, dy), clamped to a minimum and never inverted. */
export function resizeRect(
  orig: Rect, handle: ResizeHandle, dx: number, dy: number, minW: number, minH: number,
): Rect {
  let { x, y, w, h } = orig;
  if (handle.includes('w')) {
    // Dragging the left edge moves the origin, so width shrinks as x grows.
    w = Math.max(orig.w - dx, minW);
    x = orig.x + (orig.w - w);
  }
  if (handle.includes('e')) w = Math.max(orig.w + dx, minW);
  if (handle.includes('n')) {
    h = Math.max(orig.h - dy, minH);
    y = orig.y + (orig.h - h);
  }
  if (handle.includes('s')) h = Math.max(orig.h + dy, minH);
  return { x, y, w, h };
}

/** Boxes (of any kind) that intersect the rectangle spanned by two corners. */
export function idsInRect<T extends Rect & { id: string }>(
  items: T[], x0: number, y0: number, x1: number, y1: number,
): string[] {
  const ax = Math.min(x0, x1), bx = Math.max(x0, x1);
  const ay = Math.min(y0, y1), by = Math.max(y0, y1);
  return items
    .filter(n => n.x < bx && ax < n.x + n.w && n.y < by && ay < n.y + n.h)
    .map(n => n.id);
}
