import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ThreatModelApi } from '../../../../core/api/threat-model-api';
import { ConfirmService } from '../../../../core/ui/confirm';
import { ToastService } from '../../../../core/ui/toast';
import { ThreatModelStore } from '../../state/threat-model.store';
import { TemplatesDialogComponent } from './templates-dialog';

async function mount() {
  const tpl = { id: 't1', name: 'Web app', zones: 1, components: 2, flows: 1, controls: 0, createdAt: 'x' };
  const api = {
    templates: vi.fn(async () => [tpl]),
    saveTemplate: vi.fn(async () => tpl),
    deleteTemplate: vi.fn(async () => undefined),
    linkedSummaries: vi.fn(async () => [{ componentId: 'c1', threatModelId: 'tm2', name: 'Billing', openByLevel: { high: 2 }, changedSinceLinked: true }]),
  };
  const store = { id: signal('tm1'), useTemplate: vi.fn(async () => ({ zones: 1, components: 2, flows: 1, controls: 0 })) };
  const confirm = { danger: vi.fn(async () => true) };
  TestBed.configureTestingModule({
    providers: [
      { provide: ThreatModelApi, useValue: api }, { provide: ThreatModelStore, useValue: store },
      { provide: ConfirmService, useValue: confirm }, { provide: ToastService, useValue: { show: vi.fn() } },
    ],
  });
  const fixture = TestBed.createComponent(TemplatesDialogComponent);
  await fixture.whenStable();
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const button = (t: string) => [...root.querySelectorAll('button')].find(b => b.textContent?.includes(t))!;
  return { fixture, root, api, store, confirm, button };
}

describe('TemplatesDialogComponent', () => {
  it('lists templates and linked models with the change said in words', async () => {
    const { root } = await mount();
    expect(root.textContent).toContain('Web app');
    expect(root.textContent).toContain('Billing');
    expect(root.textContent).toContain('2 open threats (2 high)');
    expect(root.textContent).toContain('Changed since you last saved the link');
  });

  it('saves the model under a name, only when there is one', async () => {
    const { fixture, root, api, button } = await mount();
    expect(button('Save this model').disabled).toBe(true);
    const input = root.querySelector('input')!;
    input.value = 'Mine';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    button('Save this model').click();
    await fixture.whenStable();
    expect(api.saveTemplate).toHaveBeenCalledWith({ name: 'Mine', threatModelId: 'tm1' });
  });

  it('uses a template and deletes one only after a confirmation', async () => {
    const { fixture, root, api, store, confirm, button } = await mount();
    button('Use in this model').click();
    await fixture.whenStable();
    expect(store.useTemplate).toHaveBeenCalledWith('t1');
    root.querySelector<HTMLButtonElement>('[aria-label="Delete template Web app"]')!.click();
    await fixture.whenStable();
    expect(confirm.danger).toHaveBeenCalled();
    expect(api.deleteTemplate).toHaveBeenCalledWith('t1');
  });
});
