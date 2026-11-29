/** The editor's selection: what is selected and the ways to change it. */
import { computed, signal, type Signal } from '@angular/core';
import type {
  CanvasAnnotation, CanvasEdge, CanvasGroup, CanvasNode, SelType, Selection,
} from './editor-types';

export interface SelectionSources {
  nodes: Signal<CanvasNode[]>;
  edges: Signal<CanvasEdge[]>;
  groups: Signal<CanvasGroup[]>;
  annotations: Signal<CanvasAnnotation[]>;
}

/** Selection state over the graph signals; `ModelEditorStore` exposes it unchanged. */
export function createSelection(src: SelectionSources) {
  /** Everything currently selected. */
  const selection = signal<Selection[]>([]);

  /** The single selection, or null when zero or several are selected. */
  const selected = computed<Selection | null>(() => {
    const sel = selection();
    return sel.length === 1 ? sel[0] : null;
  });

  /** The one selected element of `type`, looked up in `list`, or null. */
  const single = <T extends { id: string }>(type: SelType, list: Signal<T[]>) => computed(() => {
    const s = selected();
    if (!s || s.type !== type) return null;
    return list().find(x => x.id === s.id) ?? null;
  });

  /** Every selected element of `type`, in the order of `list`. */
  const many = <T extends { id: string }>(type: SelType, list: Signal<T[]>) => computed(() => {
    const ids = new Set(selection().filter(s => s.type === type).map(s => s.id));
    return list().filter(x => ids.has(x.id));
  });

  return {
    selection,
    selected,
    selectionCount: computed(() => selection().length),
    hasMultiSelection: computed(() => selection().length > 1),
    /** Selected states, in model order. */
    selectedNodes: many('node', src.nodes),
    /** Selected notes and text boxes, in drawing order. */
    selectedAnnotations: many('annotation', src.annotations),
    selectedAnnotation: single('annotation', src.annotations),
    selectedGroup: single('group', src.groups),
    selectedNode: single('node', src.nodes),
    selectedEdge: single('edge', src.edges),

    isSelectedId: (id: string): boolean => selection().some(s => s.id === id),

    select: (id: string, type: SelType): void => selection.set([{ id, type }]),
    deselect: (): void => selection.set([]),

    /** Replace the selection with these states (used by the marquee). */
    selectNodes: (ids: string[]): void =>
      selection.set(ids.map(id => ({ id, type: 'node' as const }))),

    /** Replace the selection with these states and annotations. */
    selectItems: (nodeIds: string[], annotationIds: string[]): void =>
      selection.set([
        ...nodeIds.map(id => ({ id, type: 'node' as const })),
        ...annotationIds.map(id => ({ id, type: 'annotation' as const })),
      ]),

    /** Ctrl/Cmd-click: add or remove one element. */
    toggleSelect: (id: string, type: SelType): void =>
      selection.update(sel =>
        sel.some(s => s.id === id) ? sel.filter(s => s.id !== id) : [...sel, { id, type }]),

    selectAll: (): void =>
      selection.set(src.nodes().map(n => ({ id: n.id, type: 'node' as const }))),

    /** Drop the given ids from the selection (an element was removed). */
    drop: (ids: Iterable<string>): void => {
      const gone = new Set(ids);
      selection.update(sel => sel.filter(s => !gone.has(s.id)));
    },
  };
}

export type EditorSelection = ReturnType<typeof createSelection>;
