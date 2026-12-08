import { ThreatsTabComponent } from './threats-tab/threats-tab';
import { threat } from '../testing/fixtures';
import { mount } from '../testing/setup';

/** Issue #131: the threats page shows Search, Status and Group by; the rest sits behind Filters. */
describe('threat filters', () => {
  afterEach(() => vi.restoreAllMocks());

  const labels = (root: HTMLElement) => [...root.querySelectorAll('mat-form-field mat-label')].map(l => l.textContent?.trim());
  const toggle = (root: HTMLElement) =>
    [...root.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent?.includes('Filters'))!;

  it('hides category, origin, risk level, target and flag until Filters is pressed', async () => {
    const h = await mount(ThreatsTabComponent, api => { api.data.threats = [threat('t1', 1)]; });
    expect(labels(h.root)).toEqual(['Search threats', 'Status', 'Group by']);
    expect(toggle(h.root).getAttribute('aria-expanded')).toBe('false');
    toggle(h.root).click();
    await h.settle();
    expect(toggle(h.root).getAttribute('aria-expanded')).toBe('true');
    expect(labels(h.root)).toEqual(expect.arrayContaining(['Category', 'Origin', 'Current risk level', 'Target', 'Flag']));
  });
});
