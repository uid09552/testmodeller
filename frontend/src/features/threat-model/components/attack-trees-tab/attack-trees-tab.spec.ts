import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ThreatModelApi } from '../../../../core/api/threat-model-api';
import { ThreatModelStore } from '../../state/threat-model.store';
import { WorkspaceNav } from '../../state/workspace-nav';
import { AttackTreesTabComponent } from './attack-trees-tab';

async function mount(trees: unknown[]) {
  const api = {
    attackTrees: vi.fn(async () => ({
      trees,
      standalone: 2,
    })),
  };
  const nav = { go: vi.fn() };
  TestBed.configureTestingModule({
    providers: [
      { provide: ThreatModelApi, useValue: api }, { provide: WorkspaceNav, useValue: nav },
      { provide: ThreatModelStore, useValue: { model: signal({ id: 'tm1' }), threats: signal([]) } },
    ],
  });
  const fixture = TestBed.createComponent(AttackTreesTabComponent);
  await fixture.whenStable();
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
  return { root: fixture.nativeElement as HTMLElement, nav };
}

const step = (id: string, title: string, likelihood: number) =>
  ({ id, displayId: id.toUpperCase(), title, status: 'open', likelihood, operator: 'or', partial: false, children: [] });

describe('AttackTreesTabComponent', () => {
  it('explains how to start when there are no trees', async () => {
    const { root } = await mount([]);
    expect(root.textContent).toContain('No attack trees yet');
  });

  it('shows a goal with its steps and says what they imply, without changing anything', async () => {
    const goal = { ...step('t1', 'Steal data', 1), operator: 'and', rolledUpLikelihood: 2, partial: true, children: [step('t2', 'Get a token', 4), step('t3', 'Call export', 2)] };
    const { root, nav } = await mount([goal]);
    const text = root.textContent ?? '';
    expect(text).toContain('Steal data');
    expect(text).toContain('Get a token');
    expect(text).toContain('All steps are needed: the steps imply likelihood 2 of 5. Some steps are not rated');
    expect(text).toContain('never changes a rating');
    root.querySelector<HTMLButtonElement>('[aria-label="Open T2 Get a token"]')!.click();
    expect(nav.go).toHaveBeenCalledWith('threats', { select: 't2' });
  });
});
