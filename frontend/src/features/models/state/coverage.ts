/** Coverage figures of the overlay: pure types and helpers. */
import type { CanvasNode } from './editor-types';

// ── Coverage overlay ─────────────────────────────────────────────────────────
/** What the coverage overlay shows; `off` leaves the canvas as it is. */
export type CoverageView = 'off' | 'states' | 'transitions' | 'both';

export interface CoverageCount {
  covered: number;
  total: number;
  /** Covered elements whose tests all last passed; absent when unknown. */
  passing?: number;
}

/** Transition coverage of the saved model, from `GET /models/{id}/coverage`. */
export interface TransitionCoverage extends CoverageCount {
  uncoveredTransitionIds: string[];
}

/** States with no test case, and covered/total, from the editor's own tests. */
export function stateCoverage(nodes: CanvasNode[]): CoverageCount & { uncovered: Set<string> } {
  const uncovered = new Set(nodes.filter(n => (n.tests ?? []).length === 0).map(n => n.id));
  // Passing: covered, and every test on it last passed.
  const passing = nodes.filter(n =>
    (n.tests ?? []).length > 0 && n.tests.every(t => t.lastResult?.status === 'passed')).length;
  return { covered: nodes.length - uncovered.size, total: nodes.length, passing, uncovered };
}

/** "3/5" style label, or "—" when there is nothing to count against. */
export function coverageLabel(c: CoverageCount | null): string {
  return c ? `${c.covered}/${c.total}` : '—';
}
