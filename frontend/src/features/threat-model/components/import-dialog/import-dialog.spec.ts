import { TestBed } from '@angular/core/testing';
import { MatDialogRef } from '@angular/material/dialog';
import { ThreatModelApi } from '../../../../core/api/threat-model-api';
import { ToastService } from '../../../../core/ui/toast';
import { ThreatModelStore } from '../../state/threat-model.store';
import { ImportDialogComponent } from './import-dialog';
import { signal } from '@angular/core';

async function mount() {
  const proposal = {
    zones: [{ name: 'Internal' }],
    components: [{ name: 'Web', type: 'web-frontend', zone: 'Internal' }, { name: 'API', type: 'api' }],
    flows: [{ source: 'Web', target: 'API' }],
  };
  const api = {
    driftCompare: vi.fn(async () => ({ comparedAt: 'x', sourceFormat: 'csv', added: 1, removed: 1, changed: 0, findings: [{ change: 'removed', kind: 'component', name: 'Old' }] })),
    importPreview: vi.fn(async () => ({ proposal, warnings: ['Review the trust level of each zone.'] })) };
  const store = { model: signal({ id: 'tm1' }), importArchitecture: vi.fn(async () => ({ zones: 1, components: 1, flows: 0 })) };
  const close = vi.fn();
  const toasts = { show: vi.fn() };
  TestBed.configureTestingModule({
    providers: [
      { provide: ThreatModelApi, useValue: api }, { provide: ThreatModelStore, useValue: store },
      { provide: MatDialogRef, useValue: { close } }, { provide: ToastService, useValue: toasts },
    ],
  });
  const fixture = TestBed.createComponent(ImportDialogComponent);
  await fixture.whenStable();
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const button = (t: string) => [...root.querySelectorAll('button')].find(b => b.textContent?.includes(t))!;
  const settle = async () => { await fixture.whenStable(); fixture.detectChanges(); };
  const type = async (text: string) => {
    const ta = root.querySelector('textarea')!;
    ta.value = text; ta.dispatchEvent(new Event('input'));
    await settle();
  };
  return { root, api, store, close, button, settle, type };
}

describe('ImportDialogComponent', () => {
  it('cannot preview without content and cannot create before a preview', async () => {
    const { button } = await mount();
    expect(button('Preview').disabled).toBe(true);
    expect(button('Create from proposal').disabled).toBe(true);
  });

  it('previews, lets a component be left out with its flows, and only then creates', async () => {
    const { root, api, store, close, button, settle, type } = await mount();
    await type('kind,name\ncomponent,Web');
    button('Preview').click();
    await settle();
    expect(api.importPreview).toHaveBeenCalledWith('tm1', { format: 'csv', content: 'kind,name\ncomponent,Web' });
    expect(store.importArchitecture).not.toHaveBeenCalled();
    expect(root.textContent).toContain('1 zones, 2 components, 1 flows');
    expect(root.textContent).toContain('Review the trust level');
    root.querySelector<HTMLButtonElement>('[aria-label="Leave out API"]')!.click();
    await settle();
    expect(root.textContent).toContain('1 zones, 1 components, 0 flows');
    button('Create from proposal').click();
    await settle();
    expect(store.importArchitecture).toHaveBeenCalledWith(expect.objectContaining({ flows: [] }));
    expect(close).toHaveBeenCalledWith(true);
  });

  it('compares with the model without creating anything', async () => {
    const { root, api, store, button, settle, type } = await mount();
    await type('kind,name,type\ncomponent,Web,api');
    button('Compare with the model').click();
    await settle();
    expect(api.driftCompare).toHaveBeenCalledWith('tm1', { format: 'csv', content: 'kind,name,type\ncomponent,Web,api' });
    expect(root.textContent).toContain('1 added, 1 removed, 0 changed');
    expect(root.textContent).toContain('removed component Old');
    expect(store.importArchitecture).not.toHaveBeenCalled();
  });
});
