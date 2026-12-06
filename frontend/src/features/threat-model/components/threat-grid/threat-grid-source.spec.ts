import type { Threat } from '../../../../core/api/threat-model-api';
import { filterParams, groupParams, loadLines, NO_FILTERS, sortParam, ThreatLayout } from './threat-grid-source';

const g = (key: string, count: number) => ({ key, label: key, count });

describe('threat grid source', () => {
  it('sends only the filters that are set', () => {
    expect(filterParams(NO_FILTERS)).toEqual({});
    expect(filterParams({ ...NO_FILTERS, q: ' token ', status: ['open', 'candidate'], level: ['none'] }))
      .toEqual({ q: 'token', status: 'open,candidate', level: 'none' });
    expect(sortParam([{ field: 'currentScore', dir: 'desc' }, { field: 'displayId', dir: 'asc' }]))
      .toEqual({ sort: 'currentScore:desc,displayId:asc' });
    expect(groupParams('currentLevel', 'high')).toEqual({ level: 'high', levelView: 'current' });
    expect(groupParams('owner', 'Ada')).toEqual({ owner: 'Ada' });
    expect(filterParams({ ...NO_FILTERS, priority: ['high', 'low'] })).toEqual({ priority: 'high,low' });
    expect(groupParams('priority', 'high')).toEqual({ priority: 'high' });
  });

  it('maps a range of rows to requests without groups', () => {
    const l = new ThreatLayout(null, 250);
    expect(l.length).toBe(250);
    expect(l.pieces(200, 300)).toEqual([{ kind: 'fetch', group: null, offset: 200, limit: 50 }]);
  });

  it('puts a header before each group and skips collapsed groups', () => {
    const l = new ThreatLayout([g('high', 3), g('low', 2), g('none', 4)], 9, new Set(['low']));
    // 0 header high, 1-3 high, 4 header low, 5 header none, 6-9 none
    expect(l.length).toBe(10);
    expect(l.pieces(2, 7)).toEqual([
      { kind: 'fetch', group: g('high', 3), offset: 1, limit: 2 },
      { kind: 'header', group: g('low', 2) },
      { kind: 'header', group: g('none', 4) },
      { kind: 'fetch', group: g('none', 4), offset: 0, limit: 1 },
    ]);
    expect(l.pieces(8, 100)).toEqual([{ kind: 'fetch', group: g('none', 4), offset: 2, limit: 2 }]);
  });

  it('loads each piece with the group filter and keeps the order', async () => {
    const l = new ThreatLayout([g('open', 1), g('dismissed', 1)], 2);
    const fetch = vi.fn(async (p: Record<string, string>) =>
      ({ items: [{ id: `t-${p['status']}` } as Threat] }));
    const lines = await loadLines(l, 0, 4, { q: 'x' }, 'status', fetch);
    expect(lines.map(x => x.id)).toEqual(['group:open', 't-open', 'group:dismissed', 't-dismissed']);
    expect(fetch).toHaveBeenCalledWith({ q: 'x', status: 'open', offset: '0', limit: '1' });
  });
});
