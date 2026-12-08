import { TM_PHASES } from './threat-model-view';

describe('threat model pages', () => {
  it('uses one icon per page (issue #130)', () => {
    const icons = TM_PHASES.flatMap(p => p.items.map(i => i.icon));
    const dupes = icons.filter((x, i) => icons.indexOf(x) !== i);
    expect(dupes).toEqual([]);
  });
});
