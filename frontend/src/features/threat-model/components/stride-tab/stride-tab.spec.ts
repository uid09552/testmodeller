import { StrideMatrix } from '../../../../core/api/threat-model-api';
import { model } from '../../testing/fixtures';
import { byText, mount } from '../../testing/setup';
import { StrideTabComponent } from './stride-tab';

const CATS = ['spoofing', 'tampering', 'repudiation', 'information-disclosure', 'denial-of-service', 'elevation-of-privilege'] as const;
const cell = (category: (typeof CATS)[number], applicable: boolean, state = 'not-considered') =>
  ({ category, applicable, state, threatIds: state === 'open' ? ['t1'] : [] }) as StrideMatrix['rows'][number]['cells'][number];

const matrix: StrideMatrix = {
  applicable: 3, considered: 1,
  rows: [{
    kind: 'component', id: 'c1', name: 'Web app', elementClass: 'process',
    cells: CATS.map((c, i) => cell(c, i < 3, i === 0 ? 'open' : 'not-considered')),
  }],
};

describe('StrideTabComponent', () => {
  const setup = (api: { model: unknown; strideMatrixValue: StrideMatrix }) => {
    api.model = model({ method: 'stride' });
    api.strideMatrixValue = matrix;
  };

  it('shows coverage and writes state as text, not colour alone', async () => {
    const h = await mount(StrideTabComponent, setup as never);
    expect(h.root.textContent).toContain('1 of 3 applicable cells considered');
    expect(h.root.querySelector('[aria-label="Spoofing of Web app: Open"]')).toBeTruthy();
    expect(h.root.textContent).toContain('does not apply to a process');
  });

  it('records a not-applicable decision with its reason', async () => {
    const h = await mount(StrideTabComponent, setup as never);
    h.root.querySelector<HTMLElement>('[aria-label="Tampering of Web app: Not considered"]')!.click();
    await h.settle();
    h.confirm.reasonAnswer = 'No writable state';
    byText(document.body, 'button', 'Not applicable…').click();
    await h.settle();
    expect(h.api.writes('strideNotApplicable')[0].args[0]).toEqual(
      { kind: 'component', targetId: 'c1', category: 'tampering', reason: 'No writable state' });
  });
});
