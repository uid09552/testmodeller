import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { ApiError } from '../../core/api/api-error';
import { CiApi, CiConnection } from '../../core/api/ci-api';
import { ConfirmService } from '../../core/ui/confirm';
import { ToastService } from '../../core/ui/toast';
import { axeViolations } from '../../testing/axe';
import { CiConnectionDialogComponent } from './ci-connection-dialog';

const SAVED: CiConnection = {
  provider: 'github-actions', repository: 'acme/app', artifactName: 'junit', format: 'junit', enabled: true,
  hasSecret: true, lastStatus: 'failed', lastError: 'GitHub does not know this repository',
  createdAt: '2026-12-12T10:00:00Z', updatedAt: '2026-12-12T10:00:00Z',
};

async function mount(existing: CiConnection | null) {
  const imported = vi.fn();
  const api = {
    get: vi.fn(async () => { if (!existing) throw new ApiError('none', 404); return existing; }),
    save: vi.fn(async () => ({ ...SAVED, lastStatus: undefined, lastError: undefined })),
    sync: vi.fn(async () => ({ status: 'imported', files: 2, matched: 4, recorded: 4, duplicates: 0, unmatched: 0, ambiguous: 0 })),
    remove: vi.fn(async () => undefined),
  };
  const toasts = { show: vi.fn() };
  TestBed.configureTestingModule({
    providers: [
      { provide: CiApi, useValue: api }, { provide: ToastService, useValue: toasts },
      { provide: ConfirmService, useValue: { danger: vi.fn(async () => true) } },
      { provide: MatDialogRef, useValue: { close: vi.fn() } },
      { provide: MAT_DIALOG_DATA, useValue: { projects: [{ id: 'p1', name: 'Shop' }], projectId: 'p1', imported } },
    ],
  });
  const fixture = TestBed.createComponent(CiConnectionDialogComponent);
  await fixture.whenStable();
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const type = (label: string, value: string) => {
    const field = [...root.querySelectorAll('mat-form-field')].find(f => f.querySelector('mat-label')?.textContent?.trim() === label)!;
    const input = field.querySelector('input')!;
    input.value = value;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  };
  const button = (text: string) => [...root.querySelectorAll('button')].find(b => b.textContent?.includes(text))!;
  return { fixture, root, api, toasts, imported, type, button };
}

describe('CiConnectionDialogComponent', () => {
  it('cannot be saved until repository, artefact and token are given, and saves the token write-only', async () => {
    const { fixture, api, type, button } = await mount(null);
    expect(button('Save').disabled).toBe(true);
    type('Repository', 'acme/app');
    type('Artefact name', 'junit');
    expect(button('Save').disabled).toBe(true);
    type('Access token', 'tok');
    fixture.detectChanges();
    expect(button('Save').disabled).toBe(false);
    button('Save').click();
    await fixture.whenStable();
    expect(api.save).toHaveBeenCalledWith('p1', expect.objectContaining({
      provider: 'github-actions', repository: 'acme/app', artifactName: 'junit', secret: 'tok', enabled: true,
    }));
  });

  it('shows a stored connection with its failed last read, keeps the token empty and reads now', async () => {
    const { fixture, root, api, imported, type, button } = await mount(SAVED);
    expect(root.textContent).toContain('Last read failed: GitHub does not know this repository');
    expect(root.textContent).toContain('Stored. Leave empty to keep it.');
    type('Access token', '');
    expect(button('Save').disabled).toBe(false);
    button('Read now').click();
    await fixture.whenStable();
    expect(api.sync).toHaveBeenCalledWith('p1');
    expect(imported).toHaveBeenCalled();
  });

  it('has one filled button and no accessibility violations', async () => {
    const { root } = await mount(SAVED);
    expect(root.querySelectorAll('button[matbutton=filled]').length).toBe(1);
    expect(await axeViolations(root)).toEqual([]);
  });
});
