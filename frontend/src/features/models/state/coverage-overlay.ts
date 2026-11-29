/** The coverage overlay and the per-test status chips (stale, failing) of the canvas. */
import { computed, signal, type Signal } from '@angular/core';
import type { StaleReason, StaleTest } from '../../../core/api/org-api';
import type { CanvasNode } from './editor-types';
import { CoverageView, TransitionCoverage, stateCoverage } from './coverage';
import { isFailing } from './test-case';

/** Overlay state; editor-local, never part of the model and never saved. */
export function createCoverageOverlay(nodes: Signal<CanvasNode[]>, dirty: Signal<boolean>) {
  const coverageView = signal<CoverageView>('off');
  /** Saved model's transition coverage; null until fetched (or when it cannot be). */
  const transitionCoverage = signal<TransitionCoverage | null>(null);

  const showStateGaps = computed(() => coverageView() === 'states' || coverageView() === 'both');
  const showTransitionGaps = computed(() => coverageView() === 'transitions' || coverageView() === 'both');
  /** Live: follows the tests in the editor without a save. */
  const states = computed(() => stateCoverage(nodes()));
  const uncoveredTransitions = computed(() =>
    new Set(transitionCoverage()?.uncoveredTransitionIds ?? []));

  return {
    coverageView,
    transitionCoverage,
    showStateGaps,
    showTransitionGaps,
    stateCoverage: states,
    /** True while the transition figures may be behind the canvas. */
    transitionCoverageStale: computed(() => transitionCoverage() !== null && dirty()),
    isUncoveredState: (id: string): boolean => showStateGaps() && states().uncovered.has(id),
    isUncoveredTransition: (id: string): boolean => showTransitionGaps() && uncoveredTransitions().has(id),
    setTransitionCoverage: (c: TransitionCoverage | null): void => transitionCoverage.set(c),
  };
}

/** Stale generated tests (from the server) and imported results, counted per state. */
export function createTestStatus(nodes: Signal<CanvasNode[]>) {
  /** Test case id -> reasons, from `GET /models/{id}/stale-tests` of the saved model. */
  const staleTests = signal<Record<string, StaleReason[]>>({});

  /** Stale tests on one state, for its chips. */
  const staleCountOn = (node: CanvasNode): number => {
    const stale = staleTests();
    return (node.tests ?? []).filter(t => stale[t.id]?.length).length;
  };

  return {
    staleTests,
    setStaleTests: (list: StaleTest[]): void =>
      staleTests.set(Object.fromEntries(list.map(s => [s.testCaseId, s.reasons]))),
    staleReasons: (testId: string): StaleReason[] => staleTests()[testId] ?? [],
    staleCountOn,
    /** Tests on one state whose latest result failed or errored, for its chips. */
    failingCountOn: (node: CanvasNode): number =>
      (node.tests ?? []).filter(t => isFailing(t.lastResult)).length,
    /** True once any test of the model has an imported result. */
    hasResults: computed(() => nodes().some(n => (n.tests ?? []).some(t => !!t.lastResult))),
    /** Stale tests in the model, as far as the editor still holds them. */
    staleCount: computed(() => nodes().reduce((sum, n) => sum + staleCountOn(n), 0)),
  };
}
