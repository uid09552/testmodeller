import { afterNextRender, ChangeDetectionStrategy, ChangeDetectorRef, Component, inject, input, output, viewChild } from '@angular/core';
import { MatDividerModule } from '@angular/material/divider';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule, MatMenuTrigger } from '@angular/material/menu';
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
  imports: [MatDividerModule, MatIconModule, MatMenuModule],
  templateUrl: './canvas-context-menu.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  // The menu opens at the pointer from a zero-size anchor; the host adds no box.
  styles: `
    :host { display: contents; }
    .menu-anchor { position: fixed; width: 0; height: 0; }
    .menu-heading { padding: var(--tm-space-30) var(--tm-space-50); color: var(--mat-sys-on-surface-variant); }
    .menu-check { margin-inline: auto 0; }
  `,
})
export class CanvasContextMenuComponent {
  private readonly trigger = viewChild.required(MatMenuTrigger);
  readonly store = inject(ModelEditorStore);
  private readonly cdr = inject(ChangeDetectorRef);

  constructor() {
    // Open once the anchor is in the page, so the menu can position itself on it.
    afterNextRender(() => { this.trigger().openMenu(); this.cdr.markForCheck(); });
  }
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

  nodeFromLabel(id: string): string { return this.store.nodeById(id)?.label ?? id; }
}
