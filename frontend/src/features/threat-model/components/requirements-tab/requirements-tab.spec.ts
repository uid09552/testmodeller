import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { RequirementMapping, RequirementsApi } from '../../../../core/api/requirements-api';
import { ThreatModelStore } from '../../state/threat-model.store';
import { RequirementsTabComponent } from './requirements-tab';

const row = (ref: string, over: Partial<RequirementMapping> = {}): RequirementMapping => ({
  itemId: `i-${ref}`, catalogId: 'c1', catalogName: 'CIS Linux', standard: 'CIS', kind: 'benchmark', ref,
  text: `Item ${ref}`, componentTypes: ref === '1.1' ? ['service'] : [], status: 'open', threatIds: [], controlIds: [],
  covered: false, strideCategories: [], ...over,
});

async function mount(rows: RequirementMapping[], catalogs = true) {
  const api = {
    catalogs: vi.fn(async () => catalogs ? [{ id: 'c1', name: 'CIS Linux', standard: 'CIS', kind: 'benchmark', itemCount: rows.length }] : []),
    mapping: vi.fn(async () => rows),
    setMapping: vi.fn(async (_tm: string, item: string, input: { status: string }) => ({ ...rows.find(r => r.itemId === item)!, ...input })),
  };
  const open = vi.fn();
  TestBed.configureTestingModule({
    providers: [
      { provide: RequirementsApi, useValue: api },
      { provide: MatDialog, useValue: { open } },
      { provide: ThreatModelStore, useValue: { model: signal({ id: 'tm1' }), controls: signal([{ id: 'k1', displayId: 'C-1', name: 'MFA' }]) } },
    ],
  });
  const fixture = TestBed.createComponent(RequirementsTabComponent);
  await fixture.whenStable();
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
  return { fixture, root: fixture.nativeElement as HTMLElement, api, open };
}

describe('RequirementsTabComponent', () => {
  it('states coverage in words and marks a gap with text, not colour alone', async () => {
    const { root } = await mount([row('1.1', { covered: true, status: 'compliant' }), row('1.2')]);
    expect(root.textContent).toContain('1 of 2 covered by a verified control');
    expect(root.textContent).toContain('Verified control');
    expect(root.textContent).toContain('Gap');
  });

  it('names the STRIDE categories of an item in words', async () => {
    const { root } = await mount([row('A09', { strideCategories: ['repudiation', 'information-disclosure'] })]);
    expect(root.textContent).toContain('STRIDE: Repudiation, information disclosure');
  });

  it('shows only the gaps when asked', async () => {
    const { fixture, root } = await mount([row('1.1', { covered: true }), row('1.2')]);
    root.querySelector<HTMLButtonElement>('mat-slide-toggle button')!.click();
    fixture.detectChanges();
    expect(root.querySelectorAll('tbody tr').length).toBe(1);
    expect(root.querySelector('tbody th')?.textContent).toContain('1.2');
  });

  it('saves a new status', async () => {
    const { fixture, root, api } = await mount([row('1.2')]);
    root.querySelector<HTMLElement>('tbody .mat-mdc-select')!.click();
    fixture.detectChanges();
    [...document.querySelectorAll<HTMLElement>('mat-option')].find(o => o.textContent?.includes('Compliant'))!.click();
    await fixture.whenStable();
    expect(api.setMapping).toHaveBeenCalledWith('tm1', 'i-1.2', expect.objectContaining({ status: 'compliant' }));
  });

  it('offers to add a catalogue when there is none', async () => {
    const { fixture, root, open } = await mount([], false);
    [...root.querySelectorAll('button')].find(b => b.textContent?.includes('Add a catalogue'))!.click();
    fixture.detectChanges();
    expect(open).toHaveBeenCalled();
  });
});
