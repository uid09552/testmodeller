import { describe, expect, it } from 'vitest';
import { loadLines, TestLayout } from './test-case-layout';
import type { TestRow } from './test-case-view';

const g = (key: string, count: number) => ({ key, label: key, count });
const row = (id: string) => ({ test: { id } }) as unknown as TestRow;

describe('TestLayout', () => {
  it('lays a group header before its rows and skips the rows of a collapsed group', () => {
    const groups = [g('a', 3), g('b', 2)];
    expect(new TestLayout(groups, 5).length).toBe(7);
    expect(new TestLayout(groups, 5, new Set(['a'])).length).toBe(4);
    expect(new TestLayout(null, 5).length).toBe(5);
  });

  it('maps a range onto headers and slices of the groups', () => {
    const layout = new TestLayout([g('a', 3), g('b', 2)], 5);
    expect(layout.pieces(2, 6)).toEqual([
      { kind: 'fetch', group: g('a', 3), offset: 1, limit: 2 },
      { kind: 'header', group: g('b', 2) },
      { kind: 'fetch', group: g('b', 2), offset: 0, limit: 1 },
    ]);
  });

  it('loads a range with the group key as the filter of the grouped field', async () => {
    const layout = new TestLayout([g('negative', 2), g('positive', 1)], 3);
    const calls: Record<string, unknown>[] = [];
    const lines = await loadLines(layout, 0, 6, { sort: 'number:asc' }, 'polarity', async q => {
      calls.push(q);
      return { rows: [row(`${q['polarity']}-${q['offset']}`)] };
    });
    expect(lines.map(l => l.id)).toEqual(['group:negative', 'negative-0', 'group:positive', 'positive-0']);
    expect(calls[0]).toMatchObject({ polarity: 'negative', offset: 0, limit: 2, sort: 'number:asc' });
  });
});
