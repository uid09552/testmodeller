import { afterNextRender, ChangeDetectionStrategy, Component, inject, input, output, viewChild } from '@angular/core';
import { ContextMenuComponent, MenuAction } from '../../../../shared/components/context-menu/context-menu';
import { ModelEditorStore } from '../../state/model-editor.store';
import { ALL_SHAPES } from '../../state/node-shapes';
import { CANVAS_ICONS, SHAPE_ICONS } from './canvas-icons';
import type { ContextMenu } from './canvas-types';

/**
 * The right-click menu of the canvas for a state, a transition, a group or the
 * background. It only says what was chosen (`action`); the canvas does it.
 */
@Component({
  selector: 'tm-canvas-menu',
  imports: [ContextMenuComponent],
  template: `<tm-context-menu label="Actions" [heading]="heading()" menuClass="canvas-menu" (dismissed)="showChange.emit(false)" />`,
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `:host { display: contents; }`,
})
export class CanvasContextMenuComponent {
  readonly store = inject(ModelEditorStore);
  private readonly cm = viewChild.required(ContextMenuComponent);
  readonly menu = input.required<ContextMenu>();

  /** An entry was chosen, by its action id (see `ACTION_ANNOUNCEMENT`). */
  readonly action = output<string>();
  /** "Select all" was chosen. */
  readonly selectAll = output<void>();
  /** The menu closed itself (Escape, outside click). */
  readonly showChange = output<boolean>();

  readonly icons = CANVAS_ICONS;
  readonly shapeIcons = SHAPE_ICONS;
  readonly shapes = ALL_SHAPES;

  constructor() {
    // Open once the anchor is in the page, so the menu can position itself on it.
    afterNextRender(() => {
      const { x, y } = this.menu().pos;
      this.cm().open(new MouseEvent('contextmenu', { clientX: x, clientY: y }), this.actions());
    });
  }

  nodeFromLabel(id: string): string { return this.store.nodeById(id)?.label ?? id; }

  heading(): string {
    const m = this.menu();
    switch (m.type) {
      case 'node': { const n = this.store.nodeById(m.targetId!); return `${n?.label ?? 'State'} (${n?.kind ?? 'state'})`; }
      case 'edge': { const e = this.store.edgeById(m.targetId!); return `${this.nodeFromLabel(e?.fromId ?? '')} to ${this.nodeFromLabel(e?.toId ?? '')}`; }
      case 'group': return this.store.groupById(m.targetId!)?.label ?? 'Group';
      default: return 'Canvas';
    }
  }

  private do(id: string): () => void { return () => this.action.emit(id); }

  actions(): MenuAction[] {
    const m = this.menu();
    const i = this.icons;
    const del = (label: string, id: string): MenuAction => ({ label, icon: i.delete, danger: true, divider: true, run: this.do(id) });
    switch (m.type) {
      case 'node': {
        const n = this.store.nodeById(m.targetId!);
        const kind = (label: string, k: string, icon: string): MenuAction => ({ label, icon, checked: n?.kind === k, run: this.do(`set-${k}`) });
        return [
          { label: 'Rename', icon: i.rename, hint: 'F2', run: this.do('rename-node') },
          { label: 'Kind', icon: i.regular, divider: true, children: [
            kind('Set as initial', 'initial', i.initial), kind('Set as regular', 'regular', i.regular), kind('Set as final', 'final', i.final),
          ] },
          { label: 'Add transition', icon: i.arrow, run: this.do('add-transition') },
          { label: 'Shape', icon: 'category', children: this.shapes.map(sh => ({
            label: `Make ${sh.label.toLowerCase()}`, icon: this.shapeIcons[sh.value], checked: n?.shape === sh.value, run: this.do(`shape-${sh.value}`),
          })) },
          { label: 'Add test case', icon: i.addTest, divider: true, run: this.do('add-test') },
          { label: 'Duplicate', icon: i.duplicate, hint: 'Ctrl+D', run: this.do('duplicate-node') },
          del('Delete state', 'delete-node'),
        ];
      }
      case 'edge': {
        const e = this.store.edgeById(m.targetId!);
        return [
          { label: 'Edit label and guard', icon: i.rename, run: this.do('rename-edge') },
          { label: 'Reverse direction', icon: i.reverse, run: this.do('reverse-edge') },
          ...(e && e.fromId !== e.toId ? [{ label: 'Add bend point', icon: i.bend, divider: true, hint: 'Alt+click', run: this.do('add-bend-point') }] : []),
          ...(e?.routing === 'orthogonal'
            ? [{ label: 'Curved routing', icon: i.curved, run: this.do('routing-curved') }]
            : e && e.fromId !== e.toId ? [{ label: 'Right-angle routing', icon: i.orthogonal, run: this.do('routing-orthogonal') }] : []),
          ...(e && (e.curve || e.waypoints?.length) ? [{ label: 'Straighten', icon: i.straighten, run: this.do('straighten') }] : []),
          ...(e?.labelOffset ? [{ label: 'Reset label position', icon: i.resetLabel, run: this.do('reset-label') }] : []),
          del('Delete transition', 'delete-edge'),
        ];
      }
      case 'group': {
        const g = this.store.groupById(m.targetId!);
        return [
          { label: 'Select members', icon: i.selectMembers, run: this.do('group-select-members') },
          g?.collapsed
            ? { label: 'Expand group', icon: i.expand, run: this.do('group-expand') }
            : { label: 'Collapse group', icon: i.collapse, run: this.do('group-collapse') },
          { label: 'Fit to contents', icon: i.fitGroup, run: this.do('group-fit') },
          { label: 'Next colour', icon: i.recolour, run: this.do('group-recolor') },
          { label: 'Ungroup (keeps states)', icon: i.ungroup, divider: true, run: this.do('ungroup') },
          del('Delete group and states', 'group-delete-all'),
        ];
      }
      default:
        return [
          ...(this.store.nodes().length > 1 ? [{ label: 'Select all', icon: i.selectAll, hint: 'Ctrl+A', run: () => this.selectAll.emit() }] : []),
          { label: 'Add state here', icon: i.regular, divider: this.store.nodes().length > 1, run: this.do('add-state') },
          { label: 'Add initial state here', icon: i.initial, run: this.do('add-initial') },
          { label: 'Add final state here', icon: i.final, run: this.do('add-final') },
          { label: 'Reset view', icon: i.resetLabel, divider: true, run: this.do('reset-view') },
        ];
    }
  }
}
