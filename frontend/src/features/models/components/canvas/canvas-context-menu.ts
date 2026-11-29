import { ChangeDetectionStrategy, Component, inject, input, output } from '@angular/core';
import { IxModule } from '@siemens/ix-angular';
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
  imports: [IxModule],
  templateUrl: './canvas-context-menu.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  // The dropdown positions itself at the pointer; the host adds no box.
  styles: ':host { display: contents; }',
})
export class CanvasContextMenuComponent {
  readonly store = inject(ModelEditorStore);
  readonly menu = input.required<ContextMenu>();

  /** An entry was chosen, by its action id (see `ACTION_ANNOUNCEMENT`). */
  readonly action = output<string>();
  /** "Select all" was chosen. */
  readonly selectAll = output<void>();
  /** The dropdown opened or closed itself (Escape, outside click). */
  readonly showChange = output<boolean>();

  readonly icons = CANVAS_ICONS;
  readonly shapeIcons = SHAPE_ICONS;
  readonly shapes = ALL_SHAPES;

  nodeFromLabel(id: string): string { return this.store.nodeById(id)?.label ?? id; }
}
