import { StrideWalkthrough } from '../../../../core/api/threat-model-api';
import { model } from '../../testing/fixtures';
import { byText, mount } from '../../testing/setup';
import { StrideWalkTabComponent } from './stride-walk-tab';

const step = (category: string, state = 'not-considered') => ({
  category, question: `Question about ${category}?`, state, reviewed: state === 'considered', threatIds: [],
}) as StrideWalkthrough['flows'][number]['steps'][number];

const flow = (id: string, name: string, crosses: boolean, reviewed = false) => ({
  id, name, source: 'A', target: 'B', authentication: 'none', encrypted: 'no', crossesBoundary: crosses,
  assetIds: [], reviewed,
  steps: [step('tampering', reviewed ? 'considered' : 'not-considered'), step('information-disclosure')],
}) as StrideWalkthrough['flows'][number];

const walk: StrideWalkthrough = {
  questionsVersion: 1, reviewed: 1,
  flows: [flow('f1', 'Web → API', true), flow('f2', 'API → DB', false, true)],
};

describe('StrideWalkTabComponent', () => {
  const setup = (api: { model: unknown; strideWalkValue: StrideWalkthrough }) => {
    api.model = model({ method: 'stride' });
    api.strideWalkValue = walk;
  };

  it('lists the flows with their progress and opens the first one that is not reviewed', async () => {
    const h = await mount(StrideWalkTabComponent, setup as never);
    expect(h.root.textContent).toContain('1 of 2 flows reviewed');
    expect(h.root.textContent).toContain('Crosses a trust boundary');
    expect(h.root.querySelector('section[aria-label="Web → API"]')).toBeTruthy();
    expect(h.root.textContent).toContain('Question about tampering?');
  });

  it('records "considered, no threat" for the step', async () => {
    const h = await mount(StrideWalkTabComponent, setup as never);
    byText(h.root, 'button', 'Considered, no threat').click();
    await h.settle();
    expect(h.api.writes('strideConsidered')[0].args[0]).toEqual({ kind: 'flow', targetId: 'f1', category: 'tampering' });
  });

  it('shows another flow when it is picked', async () => {
    const h = await mount(StrideWalkTabComponent, setup as never);
    byText(h.root, 'button', 'API → DB').click();
    await h.settle();
    expect(h.root.querySelector('section[aria-label="API → DB"]')).toBeTruthy();
  });
});
