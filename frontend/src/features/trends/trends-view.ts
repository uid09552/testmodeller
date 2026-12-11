import type { TestResultTrends } from '../../core/api/org-api';

/** Pure view logic of the Trends page (ADR 0073). */

type Run = TestResultTrends['runs'][number];
type Model = TestResultTrends['models'][number];

/** A rate 0..1 as a whole percent, or null when there is none. */
export function percentOf(rate: number | undefined | null): number | null {
  return rate === undefined || rate === null ? null : Math.round(rate * 100);
}

/** Change of the pass rate from the run before to the newest run, in percentage points; null with fewer than two rates. */
export function passRateDelta(runs: Run[]): number | null {
  const rated = runs.filter(r => r.passRate !== undefined);
  if (rated.length < 2) return null;
  return Math.round((rated[rated.length - 1].passRate! - rated[rated.length - 2].passRate!) * 100);
}

/** Mean pass rate of the runs that have one, in whole percent. */
export function meanPassRate(runs: Run[]): number | null {
  const rated = runs.filter(r => r.passRate !== undefined);
  if (!rated.length) return null;
  return Math.round((rated.reduce((a, r) => a + r.passRate!, 0) / rated.length) * 100);
}

/** One model's passing share per run of the window, in the order of `runs`; null where the model has no result. */
export function modelSeries(m: Model, runs: Run[]): (number | null)[] {
  return runs.map(r => {
    const p = m.points.find(x => x.runId === r.runId);
    return p && p.executed > 0 ? Math.round((p.passed / p.executed) * 100) : null;
  });
}

/** The newest value of a series, for the table cell. */
export function lastOf(series: (number | null)[]): number | null {
  for (let i = series.length - 1; i >= 0; i--) if (series[i] !== null) return series[i];
  return null;
}
