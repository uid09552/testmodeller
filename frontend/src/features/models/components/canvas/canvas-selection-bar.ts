import { ChangeDetectionStrategy, Component, inject, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { AlignMode, ModelEditorStore, NODE_COLORS } from '../../state/model-editor.store';
import { CANVAS_ICONS } from './canvas-icons';

/**
 * The action bar shown while several elements are selected: align, distribute,
 * border colour, group, delete. It reports the choice; the canvas applies it.
 */
@Component({
  selector: 'tm-canvas-selection-bar',
  imports: [MatButtonModule, MatIconModule],
  templateUrl: './canvas-selection-bar.html',
  styleUrl: './canvas-selection-bar.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CanvasSelectionBarComponent {
  readonly store = inject(ModelEditorStore);
  readonly icons = CANVAS_ICONS;
  readonly colors = NODE_COLORS;

  readonly alignActions: { mode: AlignMode; label: string; icon: string }[] = [
    { mode: 'left',     label: 'Align left',           icon: 'align_horizontal_left' },
    { mode: 'center-h', label: 'Align centre',         icon: 'align_horizontal_center' },
    { mode: 'right',    label: 'Align right',          icon: 'align_horizontal_right' },
    { mode: 'top',      label: 'Align top',            icon: 'align_vertical_top' },
    { mode: 'middle',   label: 'Align middle',         icon: 'align_vertical_center' },
    { mode: 'bottom',   label: 'Align bottom',         icon: 'align_vertical_bottom' },
    { mode: 'dist-h',   label: 'Distribute across',    icon: 'horizontal_distribute' },
    { mode: 'dist-v',   label: 'Distribute down',      icon: 'vertical_distribute' },
  ];

  readonly align = output<AlignMode>();
  /** A border colour was picked; null is the default. */
  readonly colour = output<string | null>();
  readonly group = output<void>();
  readonly remove = output<void>();
}
