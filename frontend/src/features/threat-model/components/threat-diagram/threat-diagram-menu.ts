import { afterNextRender, ChangeDetectionStrategy, Component, input, output, viewChild } from '@angular/core';
import { ContextMenuComponent, MenuAction } from '../../../../shared/components/context-menu/context-menu';
import type { ArchComponent, Zone } from '../../../../core/api/threat-model-api';
import { ALL_SHAPES } from '../../../models/state/node-shapes';
import type { NodeShape } from '../../../models/state/model-editor.store';
import type { EdgeLayout } from '../../state/diagram-layout';

/** Where the context menu opens and what it was opened on. */
export interface DiagramMenu {
  kind: 'node' | 'edge' | 'zone' | 'bg'; id?: string;
  /** Where the menu opens, in viewport coordinates. */
  pos: { x: number; y: number };
  /** Where "Add here" puts things, in canvas units. */
  at: { x: number; y: number };
}

/** An entry chosen in the menu, with its argument (a shape, a zone, a routing). */
export interface MenuPick { action: string; arg?: string }

/**
 * The right-click menu of the data-flow diagram. It lists what can be done to
 * the element it was opened on and only says what was chosen; the diagram does it.
 */
@Component({
  selector: 'tm-diagram-menu',
  imports: [ContextMenuComponent],
  template: `<tm-context-menu [label]="title()" [heading]="title()" menuClass="ctx-menu" (dismissed)="showChange.emit(false)" />`,
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `:host { display: contents; }`,
})
export class DiagramMenuComponent {
  readonly menu = input.required<DiagramMenu>();
  readonly title = input.required<string>();
  /** The right-clicked component's own shape; null follows its type. */
  readonly nodeShape = input<NodeShape | null>(null);
  readonly node = input<ArchComponent | undefined>(undefined);
  /** The right-clicked flow's drawing. */
  readonly edge = input<EdgeLayout | null>(null);
  readonly zones = input<Zone[]>([]);
  /** The type "Add … here" would add, lower case. */
  readonly addLabel = input('');
  /** Whether the threat badges are shown. */
  readonly overlay = input(false);

  readonly picked = output<MenuPick>();
  /** The menu closed itself (Escape, outside click). */
  readonly showChange = output<boolean>();

  private readonly cm = viewChild.required(ContextMenuComponent);

  constructor() {
    // Open once the anchor is in the page, so the menu can position itself on it.
    afterNextRender(() => {
      const { x, y } = this.menu().pos;
      this.cm().open(new MouseEvent('contextmenu', { clientX: x, clientY: y }), this.actions());
    });
  }

  private pick(action: string, arg?: string): () => void { return () => this.picked.emit({ action, arg }); }

  /** What can be done to the element the menu was opened on. */
  actions(): MenuAction[] {
    const del = (label: string): MenuAction => ({ label, icon: 'delete', danger: true, divider: true, run: this.pick('delete') });
    switch (this.menu().kind) {
      case 'node': {
        const shape = this.nodeShape();
        const node = this.node();
        const zones = this.zones().filter(z => node?.zoneId !== z.id);
        return [
          { label: 'Edit details…', icon: 'edit', hint: 'Enter', run: this.pick('edit') },
          { label: 'Properties…', icon: 'tune', run: this.pick('properties') },
          { label: 'Add data flow', icon: 'add', run: this.pick('add-flow') },
          {
            label: 'Shape', icon: 'category', divider: true,
            children: [
              { label: 'Shape by type', checked: !shape, run: this.pick('shape') },
              ...this.shapes.map(sh => ({ label: `Make ${sh.label.toLowerCase()}`, checked: shape === sh.value, run: this.pick('shape', sh.value) })),
            ],
          },
          ...(zones.length || node?.zoneId ? [{
            label: 'Zone', icon: 'security',
            children: [
              ...zones.map(z => ({ label: `Move to ${z.name}`, run: this.pick('zone', z.id) })),
              ...(node?.zoneId ? [{ label: 'Remove from zone', run: this.pick('zone') }] : []),
            ],
          }] : []),
          { label: 'Show threats', icon: 'bolt', divider: true, run: this.pick('threats') },
          del('Delete component'),
        ];
      }
      case 'edge': {
        const e = this.edge();
        return [
          { label: 'Edit details…', icon: 'edit', run: this.pick('edit') },
          { label: 'Properties…', icon: 'tune', run: this.pick('properties') },
          { label: 'Reverse direction', icon: 'swap_horiz', run: this.pick('reverse') },
          e?.routing === 'orthogonal'
            ? { label: 'Curved routing', icon: 'gesture', divider: true, run: this.pick('routing', 'curved') }
            : { label: 'Right-angle routing', icon: 'turn_right', divider: true, run: this.pick('routing', 'orthogonal') },
          ...(e?.curve ? [{ label: 'Straighten', icon: 'horizontal_rule', run: this.pick('straighten') }] : []),
          { label: 'Show threats', icon: 'bolt', divider: true, run: this.pick('threats') },
          del('Delete data flow'),
        ];
      }
      case 'zone':
        return [
          { label: 'Edit details…', icon: 'edit', run: this.pick('edit') },
          { label: 'Properties…', icon: 'tune', run: this.pick('properties') },
          { label: 'Fit to contents', icon: 'fit_screen', run: this.pick('fit-zone') },
          del('Delete zone'),
        ];
      default:
        return [
          { label: `Add ${this.addLabel()} here`, icon: 'add', run: this.pick('add-here') },
          { label: 'Add zone here', icon: 'security', run: this.pick('zone-here') },
          { label: 'Zoom to fit', icon: 'fit_screen', divider: true, hint: 'Shift+1', run: this.pick('fit') },
          { label: this.overlay() ? 'Hide threat badges' : 'Show threat badges', icon: 'bolt', run: this.pick('overlay') },
        ];
    }
  }

  readonly shapes = ALL_SHAPES;
}
