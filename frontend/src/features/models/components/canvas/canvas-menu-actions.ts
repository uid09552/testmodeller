import {
  Anchor, CanvasNode, GROUP_COLORS, ModelEditorStore, NODE_H, NODE_W, NodeShape, StateKind,
} from '../../state/model-editor.store';
import type { ContextMenu } from './canvas-types';

/** What the menu actions need from the canvas besides the store. */
export interface MenuActionHost {
  readonly store: ModelEditorStore;
  startEdit(id: string, label: string): void;
  startDrawing(node: CanvasNode, anchor: Anchor): void;
  addBendPoint(edgeId: string, pt: { x: number; y: number }): void;
  resetView(): void;
  applyShape(shape: NodeShape, nodeId: string): void;
}

/** Does what the context menu entry `action` says, to the element `m` was opened on. */
export function runMenuAction(host: MenuActionHost, action: string, m: ContextMenu): void {
  const store = host.store;
  if (action.startsWith('shape-')) {
    host.applyShape(action.slice('shape-'.length) as NodeShape, m.targetId!);
    return;
  }

  switch (action) {
    case 'rename-node': {
      const n = store.nodeById(m.targetId!);
      if (n) { store.select(n.id, 'node'); host.startEdit(n.id, n.label); }
      break;
    }
    case 'set-initial':
    case 'set-regular':
    case 'set-final': {
      const kind = action.replace('set-', '') as StateKind;
      store.checkpoint();
      store.updateNode(m.targetId!, { kind });
      break;
    }
    case 'duplicate-node': {
      const n = store.nodeById(m.targetId!);
      if (n) {
        const copy = store.addNode(n.kind, n.x + 24, n.y + 24);
        store.updateNode(copy.id, { label: n.label + ' copy', description: n.description });
        store.select(copy.id, 'node');
      }
      break;
    }
    case 'add-test': {
      store.addTest(m.targetId!);
      store.select(m.targetId!, 'node');
      break;
    }
    case 'delete-node':
      store.removeNode(m.targetId!);
      break;
    case 'add-transition': {
      const n = store.nodeById(m.targetId!);
      if (n) host.startDrawing(n, 'right');
      break;
    }
    case 'rename-edge': {
      const edge = store.edgeById(m.targetId!);
      if (edge) store.select(edge.id, 'edge');
      break;
    }
    case 'reverse-edge': {
      const edge = store.edgeById(m.targetId!);
      if (edge) store.updateEdge(edge.id, { fromId: edge.toId, toId: edge.fromId });
      break;
    }
    case 'delete-edge':
      store.removeEdge(m.targetId!);
      break;
    case 'add-bend-point':
      host.addBendPoint(m.targetId!, { x: m.canvasX, y: m.canvasY });
      break;
    case 'straighten':
      store.straighten(m.targetId!);
      break;
    case 'routing-orthogonal':
      store.setRouting(m.targetId!, 'orthogonal');
      break;
    case 'routing-curved':
      store.setRouting(m.targetId!, 'curved');
      break;
    case 'reset-label':
      store.resetLabelOffset(m.targetId!);
      break;
    case 'add-state':
      store.addNode('regular', m.canvasX - NODE_W / 2, m.canvasY - NODE_H / 2);
      break;
    case 'add-initial':
      store.addNode('initial', m.canvasX - NODE_W / 2, m.canvasY - NODE_H / 2);
      break;
    case 'add-final':
      store.addNode('final', m.canvasX - NODE_W / 2, m.canvasY - NODE_H / 2);
      break;
    case 'reset-view':
      host.resetView();
      break;
    case 'group-recolor': {
      // Cycle to the next preset so the menu stays a single click.
      const g = store.groupById(m.targetId!);
      if (g) {
        const i = GROUP_COLORS.indexOf(g.color);
        store.checkpoint();
        store.updateGroup(g.id, { color: GROUP_COLORS[(i + 1) % GROUP_COLORS.length] });
      }
      break;
    }
    case 'group-select-members': {
      const g = store.groupById(m.targetId!);
      if (g) store.selectNodes(store.groupMembers(g).map(n => n.id));
      break;
    }
    case 'ungroup':
      store.ungroup(m.targetId!);
      break;
    case 'group-collapse':
      store.collapseGroup(m.targetId!);
      break;
    case 'group-expand':
      store.expandGroup(m.targetId!);
      break;
    case 'group-fit':
      store.fitGroup(m.targetId!);
      break;
    case 'group-delete-all':
      store.deleteGroupWithNodes(m.targetId!);
      break;
  }
}
