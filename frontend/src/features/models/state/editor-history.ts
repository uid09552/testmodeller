/** Undo and redo: snapshots of the graph, at most 50 deep. */
import { computed, signal, type WritableSignal } from '@angular/core';
import type { CanvasAnnotation, CanvasEdge, CanvasGroup, CanvasNode } from './editor-types';

export interface Graph {
  nodes: WritableSignal<CanvasNode[]>;
  edges: WritableSignal<CanvasEdge[]>;
  groups: WritableSignal<CanvasGroup[]>;
  annotations: WritableSignal<CanvasAnnotation[]>;
}

interface Snapshot { nodes: CanvasNode[]; edges: CanvasEdge[]; groups: CanvasGroup[]; annotations: CanvasAnnotation[] }

const DEPTH = 50;

export function createHistory(graph: Graph, dirty: WritableSignal<boolean>) {
  const undoStack = signal<Snapshot[]>([]);
  const redoStack = signal<Snapshot[]>([]);

  const snap = (): Snapshot => ({
    nodes:  structuredClone(graph.nodes()),
    edges:  structuredClone(graph.edges()),
    groups: structuredClone(graph.groups()),
    annotations: structuredClone(graph.annotations()),
  });
  const restore = (s: Snapshot): void => {
    graph.nodes.set(s.nodes);
    graph.edges.set(s.edges);
    graph.groups.set(s.groups ?? []);
    graph.annotations.set(s.annotations ?? []);
    dirty.set(true);
  };

  return {
    canUndo: computed(() => undoStack().length > 0),
    canRedo: computed(() => redoStack().length > 0),

    /** Record an undo point before an edit; drops the redo branch. */
    push: (): void => {
      undoStack.update(s => [...s.slice(-(DEPTH - 1)), snap()]);
      redoStack.set([]);
    },

    undo: (): void => {
      const stack = undoStack();
      if (!stack.length) return;
      const cur = snap();
      const prev = stack[stack.length - 1];
      undoStack.update(s => s.slice(0, -1));
      redoStack.update(s => [...s, cur]);
      restore(prev);
    },

    redo: (): void => {
      const stack = redoStack();
      if (!stack.length) return;
      const cur = snap();
      const next = stack[stack.length - 1];
      redoStack.update(s => s.slice(0, -1));
      undoStack.update(s => [...s, cur]);
      restore(next);
    },

    clear: (): void => { undoStack.set([]); redoStack.set([]); },
  };
}
