import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { UseCase, UseCasesApi } from '../../../../core/api/use-cases-api';
import { ConfirmService } from '../../../../core/ui/confirm';
import { ThreatModelStore } from '../../state/threat-model.store';
import { WorkspaceNav } from '../../state/workspace-nav';
import { UseCasesTabComponent } from './use-cases-tab';

const saved: UseCase = {
  id: 'u1', name: 'Sign in', actor: 'Customer', assetIds: [], createdAt: '2026-12-06T10:00:00Z', updatedAt: '2026-12-06T10:00:00Z',
  steps: [{ text: 'Open the page', componentId: 'c1' }, { text: 'Send credentials', flowId: 'f1' }],
};

async function mount(items: UseCase[] = [saved]) {
  const api = {
    list: vi.fn(async () => items),
    create: vi.fn(async (_tm: string, i: object) => ({ ...saved, ...i, id: 'u2' })),
    update: vi.fn(async (_tm: string, id: string, i: object) => ({ ...saved, ...i, id })),
    remove: vi.fn(async () => undefined),
    misuse: vi.fn(async () => ({ useCaseId: 'u1', steps: [
      { index: 0, text: 'Open the page', componentId: 'c1', threatIds: [] },
      { index: 1, text: 'Send credentials', flowId: 'f1', threatIds: ['t1'] }], flowIds: ['f1'], threatIds: ['t1'], unreviewed: [0] })),
    derive: vi.fn(async () => [{ name: 'Pay', steps: [{ text: 'Given a user' }, { text: 'When they pay' }] }]),
  };
  const nav = { go: vi.fn() };
  const store = {
    model: signal({ id: 'tm1' }), assets: signal([]), flows: signal([{ id: 'f1', sourceId: 'c1', targetId: 'c2' }]),
    components: signal([{ id: 'c1', name: 'Web' }, { id: 'c2', name: 'API' }]),
    threats: signal([{ id: 't1', displayId: 'THR-1', title: 'Sniffed' }]),
  };
  const confirm = { danger: vi.fn(async () => true) };
  TestBed.configureTestingModule({
    providers: [
      { provide: UseCasesApi, useValue: api }, { provide: WorkspaceNav, useValue: nav },
      { provide: ThreatModelStore, useValue: store }, { provide: ConfirmService, useValue: confirm },
    ],
  });
  const fixture = TestBed.createComponent(UseCasesTabComponent);
  await fixture.whenStable();
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const button = (t: string) => [...root.querySelectorAll('button')].find(b => b.textContent?.includes(t))!;
  const settle = async () => { await fixture.whenStable(); fixture.detectChanges(); };
  return { fixture, root, api, nav, confirm, button, settle };
}

describe('UseCasesTabComponent', () => {
  it('shows the threats on each step and says in words which step has none', async () => {
    const { root, settle } = await mount();
    root.querySelector<HTMLElement>('mat-nav-list button')!.click();
    await settle();
    expect(root.textContent).toContain('THR-1 Sniffed');
    expect(root.textContent).toContain('No threat yet');
    expect(root.textContent).toContain('1 steps without a threat');
  });

  it('opens the threat editor on the element of a step without a threat', async () => {
    const { root, nav, button, settle } = await mount();
    root.querySelector<HTMLElement>('mat-nav-list button')!.click();
    await settle();
    button('Add threat').click();
    expect(nav.go).toHaveBeenCalledWith('threats', { target: 'c1', add: 'spoofing' });
  });

  it('cannot be saved without a name and a step text, then creates the use case', async () => {
    const { root, api, button, settle } = await mount([]);
    button('New use case').click();
    await settle();
    expect(button('Save use case').disabled).toBe(true);
    const [name, , ...rest] = [...root.querySelectorAll<HTMLInputElement>('input')];
    name.value = 'Pay'; name.dispatchEvent(new Event('input'));
    const step = rest.find(i => i.closest('mat-form-field')?.textContent?.includes('Step 1'))!;
    step.value = 'Enter card'; step.dispatchEvent(new Event('input'));
    await settle();
    expect(button('Save use case').disabled).toBe(false);
    button('Save use case').click();
    await settle();
    expect(api.create).toHaveBeenCalledWith('tm1', expect.objectContaining({ name: 'Pay', steps: [{ text: 'Enter card' }] }));
  });

  it('turns a draft from features into an unsaved form', async () => {
    const { root, api, button, settle } = await mount([]);
    button('Draft from features').click();
    await settle();
    expect(root.textContent).toContain('Draft, 2 steps');
    button('Review draft').click();
    await settle();
    expect(api.create).not.toHaveBeenCalled();
    expect(root.querySelector<HTMLInputElement>('input')!.value).toBe('Pay');
  });

  it('deletes after a confirmation', async () => {
    const { root, api, confirm, button, settle } = await mount();
    root.querySelector<HTMLElement>('mat-nav-list button')!.click();
    await settle();
    button('Delete').click();
    await settle();
    expect(confirm.danger).toHaveBeenCalled();
    expect(api.remove).toHaveBeenCalledWith('tm1', 'u1');
  });
});
