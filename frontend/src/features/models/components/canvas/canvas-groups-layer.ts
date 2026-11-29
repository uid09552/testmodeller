import { ChangeDetectionStrategy, Component, inject, output } from '@angular/core';
import { CanvasGroup, COLLAPSED_H, COLLAPSED_W, ModelEditorStore, ResizeHandle } from '../../state/model-editor.store';

/** A press or right-click on a group, for the canvas to turn into a drag or a menu. */
export interface GroupEvent { event: MouseEvent; group: CanvasGroup }
/** A press on one of a group's eight resize handles. */
export interface GroupResizeGrab extends GroupEvent { handle: ResizeHandle }

/**
 * The group panels, painted behind everything: the tinted panel with its label,
 * the eight resize handles and the fit / delete tools of the selected one, and
 * the single box of a collapsed group.
 *
 * Rendered inside the canvas SVG through an attribute selector. Drags belong to
 * the canvas, because it owns zoom and pan.
 */
@Component({
  // The host must be an SVG <g> inside the canvas <svg>, where browsers do not
  // render unknown elements.
  // eslint-disable-next-line @angular-eslint/component-selector
  selector: 'g[tmCanvasGroups]',
  templateUrl: './canvas-groups.html',
  styleUrl: './canvas-groups-layer.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CanvasGroupsComponent {
  readonly store = inject(ModelEditorStore);

  readonly grab = output<GroupEvent>();
  readonly menu = output<GroupEvent>();
  readonly resizeStart = output<GroupResizeGrab>();
  /** Shrink-wrap the group around its states. */
  readonly fit = output<string>();
  /** Remove the grouping; the states stay. */
  readonly remove = output<string>();

  readonly collapsedW = COLLAPSED_W;
  readonly collapsedH = COLLAPSED_H;

  /** Handle positions as fractions of the group rect, plus their cursor. */
  readonly groupHandles: { h: ResizeHandle; fx: number; fy: number; cursor: string }[] = [
    { h: 'nw', fx: 0,   fy: 0,   cursor: 'nwse-resize' },
    { h: 'n',  fx: 0.5, fy: 0,   cursor: 'ns-resize'   },
    { h: 'ne', fx: 1,   fy: 0,   cursor: 'nesw-resize' },
    { h: 'e',  fx: 1,   fy: 0.5, cursor: 'ew-resize'   },
    { h: 'se', fx: 1,   fy: 1,   cursor: 'nwse-resize' },
    { h: 's',  fx: 0.5, fy: 1,   cursor: 'ns-resize'   },
    { h: 'sw', fx: 0,   fy: 1,   cursor: 'nesw-resize' },
    { h: 'w',  fx: 0,   fy: 0.5, cursor: 'ew-resize'   },
  ];
}
