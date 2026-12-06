import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ThreatModelApi } from '../../../../core/api/threat-model-api';
import { ThreatModelStore } from '../../state/threat-model.store';
import { PatternsTabComponent } from './patterns-tab';

async function mount(suggestions: object[]) {
  const api = { patternSuggestions: vi.fn(async (_tm: string, c: string) => (c === 'c1' ? suggestions : [])) };
  const store = {
    model: signal({ id: 'tm1' }),
    components: signal([{ id: 'c1', name: 'API' }, { id: 'c2', name: 'Worker' }]),
    threats: signal([{ id: 't1', displayId: 'THR-1', title: 'Flood' }, { id: 't2', displayId: 'THR-2', title: 'Forged' }]),
    controls: signal([]),
    acceptPattern: vi.fn(async () => ({ controlId: 'k1', created: true })),
  };
  TestBed.configureTestingModule({ providers: [{ provide: ThreatModelApi, useValue: api }, { provide: ThreatModelStore, useValue: store }] });
  const fixture = TestBed.createComponent(PatternsTabComponent);
  await fixture.whenStable();
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
  return { fixture, root: fixture.nativeElement as HTMLElement, store };
}

const gateway = { patternKey: 'api-gateway', name: 'API gateway in front of the service', threatIds: ['t1', 't2'] };

describe('PatternsTabComponent', () => {
  it('offers open threats as suggested as covered and changes nothing by itself', async () => {
    const { root, store } = await mount([gateway]);
    expect(root.textContent).toContain('Suggested as covered');
    expect(root.textContent).toContain('THR-1 Flood');
    expect(root.textContent).toContain('2 open threats could be covered');
    expect(store.acceptPattern).not.toHaveBeenCalled();
  });

  it('links one threat when asked', async () => {
    const { fixture, root, store } = await mount([gateway]);
    root.querySelector<HTMLButtonElement>('[aria-label^="Link THR-2"]')!.click();
    await fixture.whenStable();
    expect(store.acceptPattern).toHaveBeenCalledWith('c1', 'api-gateway', 't2');
  });

  it('says so when nothing is suggested', async () => {
    const { root } = await mount([]);
    expect(root.textContent).toContain('No pattern suggestions');
  });
});
