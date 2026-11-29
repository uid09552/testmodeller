import { ChangeDetectionStrategy, Component, inject, output } from '@angular/core';
import { IxModule } from '@siemens/ix-angular';
import {
  iconAlignCenterHorizontally, iconAlignCenterVertically, iconAlignObjectsBottom, iconAlignObjectsLeft,
  iconAlignObjectsRight, iconAlignObjectsTop, iconDistributeObjectsHorizontally, iconDistributeObjectsVertically,
} from '@siemens/ix-icons/icons';
import { AlignMode, ModelEditorStore, NODE_COLORS } from '../../state/model-editor.store';
import { CANVAS_ICONS } from './canvas-icons';

/**
 * The action bar shown while several elements are selected: align, distribute,
 * border colour, group, delete. It reports the choice; the canvas applies it.
 */
@Component({
  selector: 'tm-canvas-selection-bar',
  imports: [IxModule],
  templateUrl: './canvas-selection-bar.html',
  styleUrl: './canvas-selection-bar.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CanvasSelectionBarComponent {
  readonly store = inject(ModelEditorStore);
  readonly icons = CANVAS_ICONS;
  readonly colors = NODE_COLORS;

  readonly alignActions: { mode: AlignMode; label: string; icon: string }[] = [
    { mode: 'left',     label: 'Align left',           icon: iconAlignObjectsLeft },
    { mode: 'center-h', label: 'Align centre',         icon: iconAlignCenterHorizontally },
    { mode: 'right',    label: 'Align right',          icon: iconAlignObjectsRight },
    { mode: 'top',      label: 'Align top',            icon: iconAlignObjectsTop },
    { mode: 'middle',   label: 'Align middle',         icon: iconAlignCenterVertically },
    { mode: 'bottom',   label: 'Align bottom',         icon: iconAlignObjectsBottom },
    { mode: 'dist-h',   label: 'Distribute across',    icon: iconDistributeObjectsHorizontally },
    { mode: 'dist-v',   label: 'Distribute down',      icon: iconDistributeObjectsVertically },
  ];

  readonly align = output<AlignMode>();
  /** A border colour was picked; null is the default. */
  readonly colour = output<string | null>();
  readonly group = output<void>();
  readonly remove = output<void>();
}
