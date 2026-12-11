import type { TestResultTrends } from '../../core/api/org-api';
import { lastOf, meanPassRate, modelSeries, passRateDelta, percentOf } from './trends-view';

const run = (runId: string, passRate?: number) =>
  ({ runId, passRate, executedAt: '2026-10-01T00:00:00Z', passed: 0, failed: 0, skipped: 0, error: 0 });
const runs = [run('a', 1), run('b', 0.5), run('c')] as TestResultTrends['runs'];

describe('trends view', () => {
  it('rounds a rate to a percent and has none without one', () => {
    expect(percentOf(0.666)).toBe(67);
    expect(percentOf(undefined)).toBeNull();
  });

  it('gives the change between the last two rated runs and the mean', () => {
    expect(passRateDelta(runs)).toBe(-50);
    expect(passRateDelta([run('a', 1)] as TestResultTrends['runs'])).toBeNull();
    expect(meanPassRate(runs)).toBe(75);
    expect(meanPassRate([run('x')] as TestResultTrends['runs'])).toBeNull();
  });

  it('follows the runs for a model and leaves gaps where it has no result', () => {
    const m = {
      modelId: 'm', name: 'M', assigned: 4,
      points: [{ runId: 'a', executed: 4, passed: 4 }, { runId: 'c', executed: 2, passed: 1 }],
    } as TestResultTrends['models'][number];
    const s = modelSeries(m, runs);
    expect(s).toEqual([100, null, 50]);
    expect(lastOf(s)).toBe(50);
    expect(lastOf([null, null])).toBeNull();
  });
});
