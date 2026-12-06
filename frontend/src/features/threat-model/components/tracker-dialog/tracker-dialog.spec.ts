import { TestBed } from '@angular/core/testing';
import { MatDialogRef } from '@angular/material/dialog';
import { ConfirmService } from '../../../../core/ui/confirm';
import { ToastService } from '../../../../core/ui/toast';
import { Tracker, TrackerApi } from '../../../../core/api/tracker-api';
import { ApiError } from '../../../../core/api/api-error';
import { ThreatModelStore } from '../../state/threat-model.store';
import { TrackerStore } from '../../state/tracker.store';
import { TrackerDialogComponent } from './tracker-dialog';

const SAVED: Tracker = {
  provider: 'azure-devops', baseUrl: 'https://dev.azure.com/org', projectKey: 'Shop', issueType: 'Task',
  doneStates: ['Done'], enabled: true, hasSecret: true, createdAt: '2026-12-06T10:00:00Z', updatedAt: '2026-12-06T10:00:00Z',
};

async function mount(existing: Tracker | null) {
  const api = {
    get: vi.fn(async () => { if (!existing) throw new ApiError('none', 404); return existing; }),
    tickets: vi.fn(async () => []),
    save: vi.fn(async () => ({ ...SAVED, hookPath: '/tracker-hooks/p1/tmh_abc' })),
    test: vi.fn(async () => ({ ok: false, message: 'the tracker did not accept the credentials' })),
    sync: vi.fn(async () => ({ checked: 2, changed: 1, failed: 0, controlsImplemented: 1 })),
    remove: vi.fn(async () => undefined),
    rotateHook: vi.fn(),
  };
  const model = { refresh: vi.fn(async () => undefined) };
  const toasts = { show: vi.fn() };
  const close = vi.fn();
  TestBed.configureTestingModule({
    providers: [
      { provide: TrackerApi, useValue: api }, { provide: ToastService, useValue: toasts },
      { provide: ConfirmService, useValue: { danger: vi.fn(async () => true) } },
      { provide: ThreatModelStore, useValue: model }, { provide: MatDialogRef, useValue: { close } },
    ],
  });
  await TestBed.inject(TrackerStore).load('p1');
  const fixture = TestBed.createComponent(TrackerDialogComponent);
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
  return { fixture, root, api, toasts, model, close, type, button };
}

describe('TrackerDialogComponent', () => {
  it('cannot be saved until address, project and token are given, and asks for the Jira e-mail', async () => {
    const { fixture, root, type, button } = await mount(null);
    expect(button('Save').disabled).toBe(true);
    type('Address', 'https://x.atlassian.net');
    type('Project key', 'SEC');
    type('API token', 'tok');
    expect(button('Save').disabled).toBe(true);
    type('Account e-mail', 'me@example.com');
    fixture.detectChanges();
    expect(button('Save').disabled).toBe(false);
    expect(root.querySelectorAll('button[class*=filled], button[matbutton=filled]').length).toBeLessThanOrEqual(1);
  });

  it('saves an Azure DevOps connection with a PAT and shows the webhook address once', async () => {
    const { fixture, root, api, type, button } = await mount(null);
    const select = root.querySelector<HTMLElement>('.mat-mdc-select')!;
    select.click();
    fixture.detectChanges();
    [...document.querySelectorAll<HTMLElement>('mat-option')].find(o => o.textContent?.includes('Azure DevOps'))!.click();
    fixture.detectChanges();
    expect(root.textContent).not.toContain('Account e-mail');
    type('Address', 'https://dev.azure.com/org');
    type('Project name', 'Shop');
    type('Personal access token (PAT)', 'the-pat');
    button('Save').click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(api.save).toHaveBeenCalledWith('p1', expect.objectContaining({
      provider: 'azure-devops', projectKey: 'Shop', secret: 'the-pat', username: undefined,
    }));
    expect(root.textContent).toContain('/api/v1/tracker-hooks/p1/tmh_abc');
    // The secret field is cleared after saving.
    expect(root.querySelector<HTMLInputElement>('input[type=password]')!.value).toBe('');
  });

  it('keeps the stored token when the field is left empty', async () => {
    const { fixture, api, button, root } = await mount(SAVED);
    expect(root.textContent).toContain('Stored. Leave empty to keep it.');
    button('Save').click();
    await fixture.whenStable();
    expect(api.save).toHaveBeenCalledWith('p1', expect.objectContaining({ secret: undefined, doneStates: ['Done'] }));
  });

  it('shows what the connection test says', async () => {
    const { fixture, root, button } = await mount(SAVED);
    button('Test connection').click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(root.textContent).toContain('did not accept the credentials');
  });

  it('reads the status now and reloads the model when a control became implemented', async () => {
    const { fixture, api, model, toasts, button } = await mount(SAVED);
    button('Read status now').click();
    await fixture.whenStable();
    expect(api.sync).toHaveBeenCalledWith('p1');
    expect(model.refresh).toHaveBeenCalled();
    expect(toasts.show).toHaveBeenCalledWith(expect.objectContaining({ type: 'success' }));
  });

  it('removes the connection after a confirmation and closes', async () => {
    const { fixture, api, close, button } = await mount(SAVED);
    button('Remove').click();
    await fixture.whenStable();
    expect(api.remove).toHaveBeenCalledWith('p1');
    expect(close).toHaveBeenCalled();
  });
});
