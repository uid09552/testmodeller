/** Structural checks of a model, as shown in the Validation tab. Pure. */
import type { StaleReason } from '../../../core/api/org-api';
import { singleLine } from './node-fit';
import type { CanvasEdge, CanvasNode, ValidationIssue } from './editor-types';

/**
 * Issues in a model: initial state, dead ends, unreachable states, transitions
 * with unknown ends, and generated tests the server reports as stale
 * (`stale`: test case id -> reasons).
 */
export function validateModel(
  nodes: CanvasNode[], edges: CanvasEdge[], stale: Record<string, StaleReason[]>,
): ValidationIssue[] {
  const list: ValidationIssue[] = [];

  const initials = nodes.filter(n => n.kind === 'initial');
  if (initials.length === 0) list.push({ code: 'NO_INITIAL_STATE', severity: 'error', message: 'Model must have exactly one initial state.' });
  if (initials.length > 1) list.push({ code: 'MULTIPLE_INITIAL_STATES', severity: 'error', message: 'Model has multiple initial states.', elementId: initials[1]?.id });

  const outgoing = new Set(edges.map(e => e.fromId));
  for (const n of nodes.filter(n => n.kind !== 'final')) {
    if (!outgoing.has(n.id)) list.push({ code: 'DEAD_END', severity: 'warning', message: `"${singleLine(n.label)}" has no outgoing transitions.`, elementId: n.id });
  }

  if (initials.length === 1) {
    const reachable = new Set<string>();
    const q = [initials[0].id];
    while (q.length) {
      const id = q.shift()!;
      if (reachable.has(id)) continue;
      reachable.add(id);
      edges.filter(e => e.fromId === id).forEach(e => q.push(e.toId));
    }
    for (const n of nodes.filter(n => !reachable.has(n.id))) {
      list.push({ code: 'UNREACHABLE_STATE', severity: 'warning', message: `"${singleLine(n.label)}" is unreachable.`, elementId: n.id });
    }
  }

  const nodeIds = new Set(nodes.map(n => n.id));
  for (const e of edges) {
    if (!nodeIds.has(e.fromId)) list.push({ code: 'UNKNOWN_STATE', severity: 'error', message: `Transition "${e.label}" has unknown source.`, elementId: e.id });
    if (!nodeIds.has(e.toId))   list.push({ code: 'UNKNOWN_STATE', severity: 'error', message: `Transition "${e.label}" has unknown target.`, elementId: e.id });
  }

  // Generated test cases that no longer fit the saved model (from the server).
  for (const n of nodes) {
    for (const t of n.tests ?? []) {
      const reasons = stale[t.id];
      if (!reasons?.length) continue;
      list.push({
        code: 'STALE_TEST', severity: 'warning', elementId: n.id,
        message: `Test "${t.name}" is stale: ${reasons.map(r => r.message).join('; ')}.`,
      });
    }
  }

  return list;
}
