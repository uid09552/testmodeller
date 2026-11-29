import {
  ChangeDetectionStrategy, Component, ElementRef, inject, input, output, signal, viewChild,
} from '@angular/core';
import {
  Anchor, ANCHORS, anchorPoint, CanvasNode, ModelEditorStore, nearestAnchor,
} from '../../state/model-editor.store';
import { innerWidthFrac, LABEL_FONT_PX, labelLineH, labelLines } from '../../state/node-fit';
import { fontPx, InlineStyle, labelIsLight, shapePaint, textPaint } from '../../state/style-render';
import { shapePath } from '../../state/node-shapes';
import { CanvasTool, DrawEdge, PATH_SHAPES, Reconnect, TEST_CHIP_STEP, TEST_CHIP_W } from './canvas-types';

/** A mouse event on a state. */
export interface NodeEvent { event: MouseEvent; node: CanvasNode }
/** A press on one of a state's connector dots. */
export interface ConnectorGrab extends NodeEvent { anchor: Anchor }

/**
 * The states: body by shape, label (or the inline editor), badges, test chips,
 * connector dots and the selection ring.
 *
 * Rendered inside the canvas SVG through an attribute selector. What a press,
 * drag or edit *does* belongs to the canvas, because it owns zoom, pan and the
 * edit state; this reports the events and draws what it is given.
 */
@Component({
  // The host must be an SVG <g> inside the canvas <svg>, where browsers do not
  // render unknown elements.
  // eslint-disable-next-line @angular-eslint/component-selector
  selector: 'g[tmCanvasNodes]',
  templateUrl: './canvas-nodes.html',
  styleUrl: './canvas-nodes.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CanvasNodesComponent {
  readonly store = inject(ModelEditorStore);

  /** The states to draw (those not folded into a collapsed group). */
  readonly nodes = input.required<CanvasNode[]>();
  readonly tool = input<CanvasTool>('select');
  /** Present mode: no connector dots. */
  readonly readonly = input(false);
  /** The state whose label is being edited, and the text in the editor. */
  readonly editId = input<string | null>(null);
  readonly editValue = input('');
  /** A transition being drawn or re-attached, to show the dot a drop would use. */
  readonly drawing = input<DrawEdge | null>(null);
  readonly reconnecting = input<Reconnect | null>(null);

  readonly nodeClick = output<NodeEvent>();
  readonly nodeDown = output<NodeEvent>();
  readonly nodeUp = output<NodeEvent>();
  readonly nodeDblClick = output<NodeEvent>();
  readonly menu = output<NodeEvent>();
  readonly connectorDown = output<ConnectorGrab>();
  /** Open the state's test cases in the properties panel. */
  readonly revealTests = output<CanvasNode>();
  readonly editInput = output<string>();
  readonly editBlur = output<void>();
  readonly editKeydown = output<KeyboardEvent>();

  readonly hoveredNodeId = signal<string | null>(null);
  readonly anchors = ANCHORS;
  /** Horizontal distance between two category chips. */
  readonly TEST_CHIP_STEP = TEST_CHIP_STEP;
  /** Font size of the inline label editor: the label's normal size. */
  readonly editFontPx = LABEL_FONT_PX;

  /** The inline label editor, while one is open. */
  private readonly editField = viewChild<ElementRef<HTMLTextAreaElement>>('editField');

  /** Focuses the label editor and selects its text, once it has rendered. */
  focusEditor(): void {
    const el = this.editField()?.nativeElement;
    if (!el) return;
    el.focus();
    el.select();
  }

  testsDblClick(e: MouseEvent, node: CanvasNode): void {
    e.stopPropagation();
    e.preventDefault();
    this.revealTests.emit(node);
  }

  isIssue(id: string): boolean { return this.store.issues().some(i => i.elementId === id); }

  nodeAriaLabel(node: CanvasNode): string {
    let label = node.kind + ' state: ' + node.label;
    if (this.store.isUncoveredState(node.id)) label += ', not covered by any test case';
    const steps = this.store.pathSteps(node.id);
    if (steps?.length) label += ', path step ' + steps.join(', ');
    return label;
  }

  /** "1, 3" for an element on the highlighted path. */
  stepText(id: string): string { return (this.store.pathSteps(id) ?? []).join(', '); }

  // ── Shape and label ───────────────────────────────────────────────────
  /** Shapes drawn from `node-shapes.ts` paths rather than SVG primitives. */
  isPathShape(n: CanvasNode): boolean { return PATH_SHAPES.has(n.shape); }

  shapePathOf(n: CanvasNode): string { return shapePath(n.shape, n.w, n.h); }

  /** SVG polygon for a diamond (UML decision) of this size. */
  diamondPoints(n: CanvasNode): string {
    const hw = n.w / 2, hh = n.h / 2;
    return `${hw},0 ${n.w},${hh} ${hw},${n.h} 0,${hh}`;
  }

  /** The label wrapped as the sizing logic did, so it fits the state. */
  labelLines(n: CanvasNode): string[] { return labelLines(n.label, n.shape, n.style); }

  lineHeightOf(n: CanvasNode): number { return labelLineH(n.style); }

  /** Baseline of the first line, so the block is centred vertically. */
  labelY(n: CanvasNode, lineCount: number): number {
    const lh = labelLineH(n.style);
    return n.h / 2 + lh * 0.3 - ((lineCount - 1) * lh) / 2;
  }

  /** Light text on a dark fill: the initial state's blue, or a dark user fill. */
  labelIsLight(n: CanvasNode): boolean {
    return labelIsLight(n.style, n.kind === 'initial');
  }

  /** The user's outline and fill for a state's body. */
  nodePaint(n: CanvasNode): InlineStyle {
    return shapePaint(n.style, n.style?.stroke ? 2.5 : 1.5);
  }

  /** The user's text style for a state's label. */
  labelPaint(n: CanvasNode): InlineStyle {
    // The size is geometry (node-fit measures with it), so it comes from the same constant.
    return { ...textPaint(n.style, LABEL_FONT_PX), 'font-size': `${fontPx(n.style?.size, LABEL_FONT_PX)}px` };
  }

  /**
   * Geometry for the inline rename box, centred on the label.
   *
   * It cannot be a fixed rectangle: the shapes differ in size and a circle or
   * diamond tapers, so a box sized for the 144x48 rectangle sat above the
   * label and overlapped the outline.
   */
  editBox(n: CanvasNode): { x: number; y: number; w: number; h: number } {
    // One line is 28px; each further line adds a line height, within the state.
    const lines = labelLines(n.label, n.shape, n.style).length;
    const h = Math.min(Math.max(28, lines * labelLineH(n.style) + 12), n.h - 4);
    // Fraction of the width that stays inside the outline at mid-height.
    const frac = innerWidthFrac(n.shape);
    const w = frac === 1 ? n.w - 12 : Math.round(n.w * frac);
    return { x: (n.w - w) / 2, y: n.h / 2 - h / 2, w, h };
  }

  // ── Test chips ────────────────────────────────────────────────────────
  /**
   * Where a state's test chips sit: centred under the state, just below its
   * bottom edge.
   *
   * Outside rather than inside, because at a readable size they covered the
   * state's own name — and a shape's interior is not reliably wide where the
   * chips would be anyway, a diamond's lower half least of all.
   */
  testsTransform(node: CanvasNode): string {
    const width = this.testsRowWidth(node);
    const x = Math.round((node.w - width) / 2);
    return `translate(${x},${node.h + 13})`;
  }

  /** Width of a state's whole chip row. */
  testsRowWidth(node: CanvasNode): number {
    const count = this.store.testCounts(node).length;
    return count > 0 ? (count - 1) * TEST_CHIP_STEP + TEST_CHIP_W : 0;
  }

  // ── Connector dots ────────────────────────────────────────────────────
  /** Dot position in node-local coordinates (the group is already translated). */
  anchorLocal(n: CanvasNode, a: Anchor): { x: number; y: number } {
    const p = anchorPoint(n, a);
    return { x: p.x - n.x, y: p.y - n.y };
  }

  /**
   * While drawing, the dot that would be used if the pointer were released
   * now — highlighted so the target is obvious before the drop.
   */
  dropAnchor(n: CanvasNode): Anchor | null {
    if (this.hoveredNodeId() !== n.id) return null;
    const d = this.drawing();
    if (d) return d.fromId === n.id ? null : nearestAnchor(n, d.x2, d.y2);
    const r = this.reconnecting();
    if (r) return nearestAnchor(n, r.x, r.y);
    return null;
  }
}
