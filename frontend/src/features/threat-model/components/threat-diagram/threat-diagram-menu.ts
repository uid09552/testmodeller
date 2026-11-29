import { afterNextRender, ChangeDetectionStrategy, Component, input, output, viewChild } from '@angular/core';
import { MatDividerModule } from '@angular/material/divider';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule, MatMenuTrigger } from '@angular/material/menu';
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
  imports: [MatDividerModule, MatIconModule, MatMenuModule],
  templateUrl: './threat-diagram-menu.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host { display: contents; }
    .ctx-anchor { position: fixed; width: 0; height: 0; }
    .ctx-title { padding: var(--tm-space-20) var(--tm-space-40); }
  `,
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

  private readonly trigger = viewChild.required(MatMenuTrigger);
  readonly shapes = ALL_SHAPES;

  constructor() {
    afterNextRender(() => this.trigger().openMenu());
  }

  pick(action: string, arg?: string): void { this.picked.emit({ action, arg }); }
}
