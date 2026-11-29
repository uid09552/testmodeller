/** Icons of the canvas chrome (toolbar, quick bar, selection bar, context menu). */
import {
  iconAddSelection, iconAddTask, iconAlignObjects, iconArrowRight,
  iconCircle, iconCircleDot, iconCollapseAll, iconDiamond, iconDocument, iconDuplicate,
  iconEditorGridMagnet, iconError, iconExpandAll, iconFitToScreen, iconGroupObjects, iconHand, iconHexagon,
  iconLineDiagonal, iconMap, iconMove, iconNote, iconPalette, iconPlay, iconPlus, iconQuestion, iconRectangle,
  iconRedo, iconRename, iconReset, iconRoute, iconSearch, iconSelectAlt, iconShapes, iconStop, iconSuccess,
  iconSwapLeftRight, iconText, iconTrashcan, iconUndo, iconUngroupObjects, iconWarning, iconZoomIn, iconZoomOut,
  iconZoomSelection,
} from '@siemens/ix-icons/icons';
import type { NodeShape } from '../../state/model-editor.store';

/** Icons of the toolbar (the drawing's own shapes are not icons). */
export const CANVAS_ICONS = {
  undo: iconUndo, redo: iconRedo, zoomIn: iconZoomIn, zoomOut: iconZoomOut, centre: iconCircleDot,
  reset: iconReset, fit: iconFitToScreen, zoomSelection: iconZoomSelection, search: iconSearch,
  snap: iconEditorGridMagnet, map: iconMap, help: iconQuestion, select: iconMove, pan: iconHand,
  tidy: iconAlignObjects, error: iconError, warning: iconWarning, success: iconSuccess,
  // States: the same glyph in the toolbar, the shape bar and the context menu.
  initial: iconPlay, regular: iconRectangle, decision: iconDiamond, final: iconStop,
  note: iconNote, text: iconText, group: iconGroupObjects, delete: iconTrashcan,
  // Context menu.
  rename: iconRename, arrow: iconArrowRight, addTest: iconAddTask, duplicate: iconDuplicate,
  reverse: iconSwapLeftRight, bend: iconRoute, curved: iconRoute, orthogonal: iconLineDiagonal,
  straighten: iconLineDiagonal, resetLabel: iconReset, selectMembers: iconSelectAlt, expand: iconExpandAll,
  collapse: iconCollapseAll, fitGroup: iconFitToScreen, recolour: iconPalette, ungroup: iconUngroupObjects,
  selectAll: iconAddSelection, add: iconPlus,
};

/** One icon per node shape, for the "Make …" items of the context menu. */
export const SHAPE_ICONS: Record<NodeShape, string> = {
  circle: iconCircle, rect: iconRectangle, diamond: iconDiamond, hexagon: iconHexagon,
  parallelogram: iconShapes, cylinder: iconShapes, document: iconDocument,
};
