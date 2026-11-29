/** Icons of the canvas chrome (toolbar, quick bar, selection bar, context menu): Material Symbols names. */
import type { NodeShape } from '../../state/model-editor.store';

/** Icons of the toolbar (the drawing's own shapes are not icons). */
export const CANVAS_ICONS = {
  undo: 'undo', redo: 'redo', zoomIn: 'zoom_in', zoomOut: 'zoom_out', centre: 'filter_center_focus',
  reset: 'restart_alt', fit: 'fit_screen', zoomSelection: 'zoom_in_map', search: 'search',
  snap: 'grid_on', map: 'map', help: 'help', select: 'open_with', pan: 'pan_tool',
  tidy: 'align_horizontal_left', error: 'error', warning: 'warning', success: 'check_circle',
  // States: the same glyph in the toolbar, the shape bar and the context menu.
  initial: 'play_arrow', regular: 'crop_square', decision: 'diamond', final: 'stop',
  note: 'sticky_note_2', text: 'text_fields', group: 'group_work', delete: 'delete',
  // Context menu.
  rename: 'edit', arrow: 'arrow_right_alt', addTest: 'add_task', duplicate: 'content_copy',
  reverse: 'swap_horiz', bend: 'route', curved: 'gesture', orthogonal: 'turn_right',
  straighten: 'horizontal_rule', resetLabel: 'restart_alt', selectMembers: 'select_all', expand: 'unfold_more',
  collapse: 'unfold_less', fitGroup: 'fit_screen', recolour: 'palette', ungroup: 'ungroup',
  selectAll: 'select_all', add: 'add', check: 'check',
};

/** One icon per node shape, for the "Make …" items of the context menu. */
export const SHAPE_ICONS: Record<NodeShape, string> = {
  circle: 'circle', rect: 'crop_square', diamond: 'diamond', hexagon: 'hexagon',
  parallelogram: 'category', cylinder: 'category', document: 'description',
};
