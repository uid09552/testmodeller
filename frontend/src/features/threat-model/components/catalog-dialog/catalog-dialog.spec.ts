import { TestBed } from '@angular/core/testing';
import { ConfirmService } from '../../../../core/ui/confirm';
import { RequirementsApi } from '../../../../core/api/requirements-api';
import { RequirementsStore } from '../../state/requirements.store';
import { CatalogDialogComponent } from './catalog-dialog';

async function mount() {
  const api = {
    catalogs: vi.fn(async () => [{ id: 'c1', name: 'Mine', standard: '', kind: 'requirements', itemCount: 2 }]),
    mapping: vi.fn(async () => []),
    createCatalog: vi.fn(async () => ({})),
    importItems: vi.fn(async () => ({})),
    removeCatalog: vi.fn(async () => undefined),
  };
  const confirm = { danger: vi.fn(async () => true) };
  TestBed.configureTestingModule({
    providers: [{ provide: RequirementsApi, useValue: api }, { provide: ConfirmService, useValue: confirm }],
  });
  await TestBed.inject(RequirementsStore).load('tm1');
  const fixture = TestBed.createComponent(CatalogDialogComponent);
  await fixture.whenStable();
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const button = (t: string) => [...root.querySelectorAll('button')].find(b => b.textContent?.includes(t))!;
  return { fixture, root, api, confirm, button };
}

describe('CatalogDialogComponent', () => {
  it('lists catalogues and deletes one after a confirmation', async () => {
    const { fixture, root, api, confirm } = await mount();
    expect(root.textContent).toContain('Mine');
    root.querySelector<HTMLButtonElement>('[aria-label="Delete Mine"]')!.click();
    await fixture.whenStable();
    expect(confirm.danger).toHaveBeenCalled();
    expect(api.removeCatalog).toHaveBeenCalledWith('c1');
  });

  it('imports pasted CSV into a new catalogue, only when there is text', async () => {
    const { fixture, root, api, button } = await mount();
    expect(button('Import').disabled).toBe(true);
    const ta = root.querySelector('textarea')!;
    ta.value = 'ref,text\nA,b';
    ta.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    button('Import').click();
    await fixture.whenStable();
    expect(api.createCatalog).toHaveBeenCalledWith(expect.objectContaining({ csv: 'ref,text\nA,b' }));
  });
});
