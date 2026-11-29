/** Types and constants shared by the canvas and its parts. */
import type { Anchor, AnnotationKind, ResizeHandle, StateKind } from '../../state/model-editor.store';

/** Shapes offered in the quick bar as drag sources. */
export const PALETTE: { kind: StateKind; label: string }[] = [
  { kind: 'initial',  label: 'Start state (circle)' },
  { kind: 'regular',  label: 'State (rectangle)' },
  { kind: 'decision', label: 'Decision (diamond)' },
  { kind: 'final',    label: 'End state' },
];

/** Palette tools for elements that are not part of the model. */
export const ANNOTATION_TOOLS: { kind: AnnotationKind; label: string }[] = [
  { kind: 'note', label: 'Note' },
  { kind: 'text', label: 'Text' },
];

/**
 * What a left-drag on the canvas does.
 *
 * `select` is the editing default: drag the background to marquee-select, drag
 * a state to move it. `pan` is the hand tool: a left-drag moves the view
 * wherever it starts, which is what you want while reading a diagram you do
 * not mean to change.
 */
export type CanvasTool = 'select' | 'pan';

export interface DragState {
  /** The grabbed state or annotation (`isNote`). */
  nodeId: string; isNote?: boolean; startX: number; startY: number; origX: number; origY: number;
  /** Starting positions of every co-selected state, for moving them together. */
  others: { id: string; x: number; y: number }[];
  /** Starting positions of every co-selected annotation. */
  notes: { id: string; x: number; y: number }[];
  /** Set on the first move, which records the drag's one undo step. */
  moved?: boolean;
}

/** Dragging one of an annotation's resize handles. */
export interface NoteResize {
  id: string; handle: ResizeHandle; startX: number; startY: number;
  orig: { x: number; y: number; w: number; h: number };
}

/** Rubber-band selection rectangle, in canvas coordinates. */
export interface Marquee { x0: number; y0: number; x1: number; y1: number; additive: boolean }

/** Dragging a whole group by its panel. */
export interface GroupDrag { groupId: string; startX: number; startY: number }

/** Dragging one of a group's eight resize handles. */
export interface GroupResize {
  groupId: string;
  handle: ResizeHandle;
  startX: number;
  startY: number;
  orig: { x: number; y: number; w: number; h: number };
}

/** A transition being drawn from a connector dot to the cursor. */
export interface DrawEdge { fromId: string; fromAnchor: Anchor; x1: number; y1: number; x2: number; y2: number }

/** Dragging one end of an existing transition onto a different dot. */
export interface Reconnect { edgeId: string; end: 'from' | 'to'; x: number; y: number }

export interface ContextMenu {
  /** Viewport coordinates the menu opens at (the dropdown's `anchorPosition`). */
  pos: { x: number; y: number };
  /** World coordinates, for "add state here". */
  canvasX: number;
  canvasY: number;
  type:    'node' | 'edge' | 'canvas' | 'group';
  targetId: string | null;
}

/** Convert mouse event to canvas (SVG user-space) coordinates. */
export function toCanvas(e: MouseEvent, svg: SVGSVGElement, zoom: number, panX: number, panY: number) {
  const r = svg.getBoundingClientRect();
  return { x: (e.clientX - r.left - panX) / zoom, y: (e.clientY - r.top - panY) / zoom };
}

/** What a screen reader hears after a menu action (the canvas has no other text for it). */
export const ACTION_ANNOUNCEMENT: Record<string, string> = {
  'add-state': 'State added', 'add-initial': 'Initial state added', 'add-final': 'Final state added',
  'add-transition': 'Drawing a transition: choose the target state', 'add-test': 'Test case added',
  'delete-node': 'State deleted', 'delete-edge': 'Transition deleted', 'duplicate-node': 'State duplicated',
  'rename-node': 'Renaming the state', 'rename-edge': 'Renaming the transition',
  'set-initial': 'Set as initial state', 'set-regular': 'Set as normal state', 'set-final': 'Set as final state',
  'reverse-edge': 'Transition reversed', 'straighten': 'Transition straightened',
  'routing-curved': 'Curved routing', 'routing-orthogonal': 'Right-angle routing',
  'add-bend-point': 'Bend point added', 'reset-label': 'Label position reset', 'reset-view': 'View reset',
  'ungroup': 'Group removed', 'group-delete-all': 'Group and its states deleted',
  'group-collapse': 'Group collapsed', 'group-expand': 'Group expanded', 'group-fit': 'Group fitted',
  'group-select-members': 'Group members selected', 'group-recolor': 'Group colour changed',
};

/** Shapes with no SVG primitive of their own. */
export const PATH_SHAPES: ReadonlySet<string> = new Set(['hexagon', 'parallelogram', 'cylinder', 'document']);

/** Test-chip geometry; the template and `testsTransform` must agree on it. */
export const TEST_CHIP_W = 31;
export const TEST_CHIP_STEP = 34;
