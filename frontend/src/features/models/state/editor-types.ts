/** Types, constants and pure helpers of the editor's graph (states, transitions, groups, notes, styling). */
import { anchorInset } from './node-shapes';
import type { StateTest } from './test-case';

export type StateKind = 'initial' | 'regular' | 'decision' | 'final';

/** Shape drawn for a state; presentation only, it never changes the kind. */
export type NodeShape =
  | 'circle' | 'rect' | 'diamond'
  | 'hexagon' | 'parallelogram' | 'cylinder' | 'document';

/** Default shape per kind: start is a circle, steps are rectangles,
 *  decisions are diamonds, and the end state keeps its rectangle. */
export const SHAPE_FOR_KIND: Record<StateKind, NodeShape> = {
  initial:  'circle',
  regular:  'rect',
  decision: 'diamond',
  final:    'rect',
};

/** Default footprint per shape. */
export const SIZE_FOR_SHAPE: Record<NodeShape, { w: number; h: number }> = {
  circle:        { w: 88,  h: 88 },
  rect:          { w: 144, h: 48 },
  diamond:       { w: 172, h: 104 },
  hexagon:       { w: 160, h: 56 },
  parallelogram: { w: 160, h: 52 },
  cylinder:      { w: 120, h: 72 },
  document:      { w: 150, h: 60 },
};

/** Fill presets offered in the quick bar; `null` means "use the kind default". */
export const NODE_COLORS: { name: string; value: string | null }[] = [
  { name: 'Default', value: null },
  { name: 'Blue',    value: '#4f6ef2' },
  { name: 'Teal',    value: '#14b8a6' },
  { name: 'Green',   value: '#22c55e' },
  { name: 'Amber',   value: '#f59e0b' },
  { name: 'Red',     value: '#ef4444' },
  { name: 'Violet',  value: '#8b5cf6' },
  { name: 'Slate',   value: '#64748b' },
];

/** True when white text reads better than dark text on `hex`. */
export function needsLightText(hex: string): boolean {
  const h = hex.replace('#', '');
  const n = h.length === 3 ? h.split('').map(c => c + c).join('') : h;
  const r = parseInt(n.slice(0, 2), 16);
  const g = parseInt(n.slice(2, 4), 16);
  const b = parseInt(n.slice(4, 6), 16);
  // Rec. 601 luma
  return (0.299 * r + 0.587 * g + 0.114 * b) < 150;
}

export interface CanvasNode {
  id: string;
  label: string;
  kind: StateKind;
  x: number;
  y: number;
  w: number;
  h: number;
  description?: string;
  /** Requirement tags (backlog URLs or short keys); carried through saves. */
  requirements?: string[];
  /** Shared state key (ADR 0030); carried through saves. */
  sharedState?: string;
  tests: StateTest[];
  shape: NodeShape;
  /** The user's styling; absent keys keep the kind's default look. */
  style?: ElementStyle;
}

// ── Element styling (presentation only) ─────────────────────────────────────
export type LineDash = 'dashed' | 'dotted';
export type LineWidth = 1 | 2 | 3 | 4;
export type TextSize = 's' | 'l';
export type ArrowKind = 'open' | 'line';

/**
 * How a state, transition or annotation looks. Every key is optional and an
 * absent key means "default", so choosing "Default" in a control deletes it.
 */
export interface ElementStyle {
  /** Line (outline) colour. */
  stroke?: string;
  dash?: LineDash;
  width?: LineWidth;
  fill?: string;
  /** Text colour. */
  text?: string;
  /** Font size; absent is normal. */
  size?: TextSize;
  bold?: boolean;
  italic?: boolean;
  /** Arrowhead of a transition; absent is filled. */
  arrow?: ArrowKind;
}

export type StyleKey = keyof ElementStyle;
export type StyleValue = ElementStyle[StyleKey] | null;

export const STYLE_KEYS: StyleKey[] = ['stroke', 'dash', 'width', 'fill', 'text', 'size', 'bold', 'italic', 'arrow'];

/** The style keys each kind of element supports. */
export const STYLE_KEYS_FOR: Record<'node' | 'edge' | AnnotationKind, StyleKey[]> = {
  node: ['stroke', 'dash', 'width', 'fill', 'text', 'size', 'bold', 'italic'],
  edge: ['stroke', 'dash', 'width', 'text', 'size', 'bold', 'italic', 'arrow'],
  note: ['stroke', 'dash', 'width', 'fill', 'text', 'size', 'bold', 'italic'],
  text: ['text', 'size', 'bold', 'italic'],
};

// ── Annotations (not part of the model) ────────────────────────────────────
/** A note is a filled box with a folded corner; a text box is bare text. */
export type AnnotationKind = 'note' | 'text';

/**
 * A note or text box on the canvas. It explains the diagram and is not part
 * of the model: it lives only in the layout, and nothing computed from the
 * model (validation, generation, coverage, AI) ever sees it.
 */
export interface CanvasAnnotation {
  id: string;
  kind: AnnotationKind;
  x: number;
  y: number;
  w: number;
  h: number;
  text: string;
  style?: ElementStyle;
}

/** Longest annotation text, so notes cannot crowd out the layout's size limit. */
export const ANNOTATION_MAX_TEXT = 2000;
export const ANNOTATION_SIZE: Record<AnnotationKind, { w: number; h: number }> = {
  note: { w: 168, h: 96 },
  text: { w: 168, h: 32 },
};
export const ANNOTATION_MIN_W = 60;
/** Inner padding of a note around its text. */
export const NOTE_PAD = 10;

/** Keys that change how big a label is, and so a state's fitted size. */
export const TEXT_METRIC_KEYS: StyleKey[] = ['size', 'bold', 'italic'];

/**
 * `style` with `key` set to `value`, or with `key` removed when `value` is
 * null, undefined or false. Undefined when nothing is left.
 */
export function withStyle(style: ElementStyle | undefined, key: StyleKey, value: StyleValue): ElementStyle | undefined {
  const next: Record<string, unknown> = { ...(style ?? {}) };
  if (value === null || value === undefined || value === false) delete next[key];
  else next[key] = value;
  return Object.keys(next).length ? next as ElementStyle : undefined;
}

/** The four connector dots on a state. */
export type Anchor = 'top' | 'right' | 'bottom' | 'left';

export const ANCHORS: Anchor[] = ['top', 'right', 'bottom', 'left'];

/**
 * Position of a connector dot: the middle of a side of the bounding box,
 * where every shape touches it, moved in to the outline where a shape is
 * inset there (see `node-shapes.ts`).
 */
export function anchorPoint(n: CanvasNode, a: Anchor): { x: number; y: number } {
  const i = anchorInset(n.shape, a, n.w, n.h);
  switch (a) {
    case 'top':    return { x: n.x + n.w / 2,     y: n.y + i };
    case 'right':  return { x: n.x + n.w - i,     y: n.y + n.h / 2 };
    case 'bottom': return { x: n.x + n.w / 2,     y: n.y + n.h - i };
    case 'left':   return { x: n.x + i,           y: n.y + n.h / 2 };
  }
}

/** The connector dot nearest to a point, for picking a drop target. */
export function nearestAnchor(n: CanvasNode, px: number, py: number): Anchor {
  let best: Anchor = 'top';
  let bestD = Infinity;
  for (const a of ANCHORS) {
    const p = anchorPoint(n, a);
    const d = (p.x - px) ** 2 + (p.y - py) ** 2;
    if (d < bestD) { bestD = d; best = a; }
  }
  return best;
}

export interface CanvasEdge {
  id: string;
  fromId: string;
  toId: string;
  label: string;
  guard?: string;
  action?: string;
  /** Expected result of taking the transition (used as a generated step's "Then"). */
  expected?: string;
  /** Relative likelihood in a random walk (0..1000, default 1); carried through saves. */
  weight?: number;
  /** Requirement tags (backlog URLs or short keys); carried through saves. */
  requirements?: string[];
  curve: number; // perpendicular bezier offset (0 = straight)
  /** Connector dots this transition joins. Absent on edges stored before
   *  anchors existed, which fall back to centre-to-centre geometry. */
  fromAnchor?: Anchor;
  toAnchor?: Anchor;
  /** Bend points the transition passes through, in order (canvas coordinates). */
  waypoints?: { x: number; y: number }[];
  /** Curved (default) or right-angle segments. */
  routing?: 'curved' | 'orthogonal';
  /** The label's offset from its default position. */
  labelOffset?: { dx: number; dy: number };
  /** The user's styling; absent keys keep the default look. */
  style?: ElementStyle;
}

/**
 * A visual grouping of states, painted behind everything as a tinted panel.
 *
 * Membership is spatial: a state belongs to the group when its centre lies
 * inside the rectangle. That is what makes the group resizable — dragging an
 * edge takes states in or out — and it means there is no member list that can
 * fall out of step with the geometry.
 */
export interface CanvasGroup {
  id: string;
  label: string;
  /** Base colour; the fill is this at `opacity`, the border at full strength. */
  color: string;
  /** Fill opacity, 0–1. Defaults to 0.1. */
  opacity: number;
  /** Folded into a single box; `members` is fixed while it is. */
  collapsed?: boolean;
  /** The states folded away, snapshotted when collapsing. */
  members?: string[];
  x: number;
  y: number;
  w: number;
  h: number;
}

export type ResizeHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

export const GROUP_MIN_W = 120;
/** Size of a collapsed group's box. */
export const COLLAPSED_W = 200;
export const COLLAPSED_H = 56;

/** A collapsed group's box, as a stand-in state for drawing transitions to it. */
export function collapsedNode(g: CanvasGroup): CanvasNode {
  return {
    id: g.id, label: g.label, kind: 'regular', x: g.x, y: g.y,
    w: COLLAPSED_W, h: COLLAPSED_H, shape: 'rect', tests: [],
  };
}
export const GROUP_MIN_H = 100;

export const GROUP_PAD = 26;
export const GROUP_LABEL_H = 26;

export const GROUP_COLORS = ['#4f6ef2', '#14b8a6', '#22c55e', '#f59e0b', '#ef4444', '#8b5cf6', '#64748b'];

export type AlignMode =
  | 'left' | 'center-h' | 'right'
  | 'top'  | 'middle'   | 'bottom'
  | 'dist-h' | 'dist-v';

export type SelType = 'node' | 'edge' | 'group' | 'annotation';

export type BottomTab = 'scenario' | 'testcases' | 'validation' | 'simulate';
export interface Selection { id: string; type: SelType }

/** A search result on the canvas. */
export interface SearchHit { id: string; type: 'node' | 'edge'; label: string; detail?: string }

export interface ValidationIssue {
  code: string;
  severity: 'error' | 'warning';
  message: string;
  elementId?: string;
}


export type ModelStatus = 'draft' | 'review' | 'approved';

export const NODE_W = 144;
export const NODE_H = 48;
