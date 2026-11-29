import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDividerModule } from '@angular/material/divider';
import { MatIconModule } from '@angular/material/icon';
import type { AnnotationKind, StateKind } from '../../state/model-editor.store';
import { CANVAS_ICONS } from './canvas-icons';
import { ANNOTATION_TOOLS, PALETTE } from './canvas-types';

/** A shape or note picked up from the quick bar. */
export interface PaletteDrag { event: DragEvent; kind: StateKind | AnnotationKind }

/** The floating bar of shapes and notes to drag onto the canvas. The canvas takes the drop. */
@Component({
  selector: 'tm-canvas-quickbar',
  imports: [MatButtonModule, MatDividerModule, MatIconModule],
  templateUrl: './canvas-quickbar.html',
  styleUrl: './canvas-quickbar.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CanvasQuickbarComponent {
  readonly icons = CANVAS_ICONS;
  readonly palette = PALETTE;
  readonly annotationTools = ANNOTATION_TOOLS;

  /** Kind currently being dragged out of the palette, to fade its tool. */
  readonly dragKind = input<StateKind | AnnotationKind | null>(null);

  readonly dragStart = output<PaletteDrag>();
  readonly dragEnd = output<void>();
}
