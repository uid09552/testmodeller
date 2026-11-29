import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatSliderModule } from '@angular/material/slider';
import { fv } from '../../../../core/ui/form-events';
import { StatusPillComponent } from '../../../../shared/components/status-pill/status-pill';
import { singleLine } from '../../state/node-fit';
import { ALL_SHAPES } from '../../state/node-shapes';
import { StyleChange, StyleSectionComponent, StyleTarget } from '../style-section/style-section';
import {
  ANNOTATION_MAX_TEXT, CanvasAnnotation, CanvasEdge, CanvasNode, ModelEditorStore, ModelStatus, StateKind, NodeShape,
  GROUP_COLORS, AlignMode, CanvasGroup,
} from '../../state/model-editor.store';

@Component({
  selector: 'tm-properties-panel',
  imports: [
    StyleSectionComponent, MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule, MatSelectModule,
    MatSliderModule, StatusPillComponent,
  ],
  templateUrl: './properties-panel.html',
  styleUrl: './properties-panel.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PropertiesPanelComponent {
  readonly store = inject(ModelEditorStore);

  readonly fv = fv;

  /** The shape picked in the shape select. */
  shapeOf(e: unknown): NodeShape { return fv.str(e) as NodeShape; }

  /** The current text of the field that fired a native `change` (commit on leaving the field). */
  val(e: Event): string {
    return String((e.target as { value?: string | null }).value ?? '');
  }

  setStatus(v: string): void { this.store.setStatus(v as ModelStatus); }
  setRouting(edgeId: string, v: string): void { this.store.setRouting(edgeId, v === 'orthogonal' ? 'orthogonal' : 'curved'); }

  statusLabel(s: string): string { return s.charAt(0).toUpperCase() + s.slice(1); }

  // ── Style ─────────────────────────────────────────────────────────────
  /** The selected states and transitions, as the style section sees them. */
  readonly styleTargets = computed<StyleTarget[]>(() => {
    const ids = new Set(this.store.selection().map(s => s.id));
    return [
      ...this.store.nodes().filter(n => ids.has(n.id)).map(n => ({ kind: 'node' as const, style: n.style })),
      ...this.store.edges().filter(e => ids.has(e.id)).map(e => ({ kind: 'edge' as const, style: e.style })),
      ...this.store.annotations().filter(a => ids.has(a.id)).map(a => ({ kind: a.kind, style: a.style })),
    ];
  });

  // ── Annotation bindings ───────────────────────────────────────────────
  readonly maxNoteText = ANNOTATION_MAX_TEXT;

  /** Committing the text field is one undo step; an emptied annotation is removed. */
  setNoteText(a: CanvasAnnotation, v: string): void {
    this.store.checkpoint();
    this.store.commitAnnotationText(a.id, v);
  }

  /** A style change applies to everything selected, as one undo step. */
  applyStyle(c: StyleChange): void { this.store.styleSelection(c.key, c.value); }

  // ── Node bindings ─────────────────────────────────────────────────────
  getNodeLabel(n: CanvasNode): string { return n.label; }
  setNodeLabel(n: CanvasNode, v: string): void { this.store.updateNode(n.id, { label: v.trim() || 'State' }); }

  getNodeKind(n: CanvasNode): StateKind { return n.kind; }
  setNodeKind(n: CanvasNode, v: string): void { this.store.updateNode(n.id, { kind: v as StateKind }); }

  getNodeDesc(n: CanvasNode): string { return n.description ?? ''; }
  setNodeDesc(n: CanvasNode, v: string): void { this.store.updateNode(n.id, { description: v }); }

  // ── Edge bindings ─────────────────────────────────────────────────────
  getEdgeLabel(e: CanvasEdge): string { return e.label; }
  setEdgeLabel(e: CanvasEdge, v: string): void { this.store.updateEdge(e.id, { label: v }); }

  getEdgeGuard(e: CanvasEdge): string { return e.guard ?? ''; }
  setEdgeGuard(e: CanvasEdge, v: string): void { this.store.updateEdge(e.id, { guard: v || undefined }); }

  getEdgeAction(e: CanvasEdge): string { return e.action ?? ''; }
  setEdgeExpected(e: CanvasEdge, v: string): void { this.store.updateEdge(e.id, { expected: v || undefined }); }
  /** From the number input; empty goes back to the default weight. */
  setEdgeWeight(e: CanvasEdge, ev: unknown): void {
    const n = fv.numNul(ev) ?? NaN;
    this.store.updateEdge(e.id, {
      weight: Number.isInteger(n) && n >= 0 && n <= 1000 ? n : undefined,
    });
  }
  /** Requirement tags are typed as a comma-separated list. */
  requirementsText(tags: string[] | undefined): string { return (tags ?? []).join(', '); }
  private parseRequirements(ev: unknown): string[] | undefined {
    const raw: string = fv.str(ev);
    const tags = [...new Set(raw.split(',').map(t => t.trim()).filter(Boolean))].slice(0, 50);
    return tags.length ? tags : undefined;
  }
  setNodeRequirements(n: CanvasNode, ev: unknown): void {
    this.store.updateNode(n.id, { requirements: this.parseRequirements(ev) });
  }
  setNodeSharedState(n: CanvasNode, ev: unknown): void {
    const key = fv.str(ev).trim();
    this.store.updateNode(n.id, { sharedState: key || undefined });
  }
  setEdgeRequirements(e: CanvasEdge, ev: unknown): void {
    this.store.updateEdge(e.id, { requirements: this.parseRequirements(ev) });
  }
  setEdgeAction(e: CanvasEdge, v: string): void { this.store.updateEdge(e.id, { action: v || undefined }); }

  nodeName(id: string): string { return singleLine(this.store.nodeById(id)?.label ?? id.slice(0, 8)); }

  // ── Model meta ────────────────────────────────────────────────────────
  statusOptions: ModelStatus[] = ['draft', 'review', 'approved'];

  readonly groupColors = GROUP_COLORS;

  readonly alignActions: { mode: AlignMode; label: string; icon: string }[] = [
    { mode: 'left',     label: 'Align left',        icon: 'align_horizontal_left' },
    { mode: 'center-h', label: 'Align centre',      icon: 'align_horizontal_center' },
    { mode: 'right',    label: 'Align right',       icon: 'align_horizontal_right' },
    { mode: 'top',      label: 'Align top',         icon: 'align_vertical_top' },
    { mode: 'middle',   label: 'Align middle',      icon: 'align_vertical_center' },
    { mode: 'bottom',   label: 'Align bottom',      icon: 'align_vertical_bottom' },
    { mode: 'dist-h',   label: 'Distribute across', icon: 'horizontal_distribute' },
    { mode: 'dist-v',   label: 'Distribute down',   icon: 'vertical_distribute' },
  ];

  selectGroupMembers(g: CanvasGroup): void {
    this.store.selectNodes(this.store.groupMembers(g).map(n => n.id));
  }

  setGroupColor(id: string, color: string): void {
    this.store.checkpoint();
    this.store.updateGroup(id, { color });
  }

  setGroupOpacity(id: string, percent: unknown): void {
    this.store.updateGroup(id, { opacity: Number(percent) / 100 });
  }
  readonly shapes = ALL_SHAPES;
}
