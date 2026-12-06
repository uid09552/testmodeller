import { TestBed } from '@angular/core/testing';
import { ConfirmService } from '../../../../core/ui/confirm';
import { ToastService } from '../../../../core/ui/toast';
import { Tracker, TrackerApi, TrackerTicket } from '../../../../core/api/tracker-api';
import { ApiError } from '../../../../core/api/api-error';
import { TrackerStore } from '../../state/tracker.store';
import { TicketComponent } from './ticket';

const TRACKER: Tracker = {
  provider: 'azure-devops', baseUrl: 'https://dev.azure.com/org', projectKey: 'Shop', issueType: 'Task',
  doneStates: [], enabled: true, hasSecret: true, createdAt: '2026-12-06T10:00:00Z', updatedAt: '2026-12-06T10:00:00Z',
};
const TICKET: TrackerTicket = {
  id: 't1', threatId: 'thr1', externalId: '42', url: 'https://dev.azure.com/org/Shop/_workitems/edit/42',
  status: 'Active', done: false, createdAt: '2026-12-06T10:00:00Z',
};

async function mount(tracker: Tracker | null, tickets: TrackerTicket[], kind: 'threat' | 'control' = 'threat') {
  const api = {
    get: vi.fn(async () => { if (!tracker) throw new ApiError('none', 404); return tracker; }),
    tickets: vi.fn(async () => tickets),
    createTicket: vi.fn(async (_p: string, k: string, id: string) => ({
      ...TICKET, id: 't2', externalId: '43', threatId: k === 'threat' ? id : undefined, controlId: k === 'control' ? id : undefined,
    })),
    removeTicket: vi.fn(async () => undefined),
  };
  const toasts = { show: vi.fn() };
  const confirm = { danger: vi.fn(async () => true) };
  TestBed.configureTestingModule({
    providers: [
      { provide: TrackerApi, useValue: api }, { provide: ToastService, useValue: toasts },
      { provide: ConfirmService, useValue: confirm },
    ],
  });
  await TestBed.inject(TrackerStore).load('p1');
  const fixture = TestBed.createComponent(TicketComponent);
  fixture.componentRef.setInput('kind', kind);
  fixture.componentRef.setInput('targetId', kind === 'threat' ? 'thr1' : 'ctl1');
  await fixture.whenStable();
  fixture.detectChanges();
  return { fixture, root: fixture.nativeElement as HTMLElement, api, toasts, confirm };
}

describe('TicketComponent', () => {
  it('hints at the connection when the project has no tracker', async () => {
    const { root } = await mount(null, []);
    expect(root.textContent).toContain('Connect an issue tracker');
    expect(root.querySelector('button')).toBeNull();
  });

  it('creates a ticket for a threat and shows its link and status', async () => {
    const { fixture, root, api, toasts } = await mount(TRACKER, []);
    const button = [...root.querySelectorAll('button')].find(b => b.textContent?.includes('Create ticket'))!;
    button.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(api.createTicket).toHaveBeenCalledWith('p1', 'threat', 'thr1');
    expect(toasts.show).toHaveBeenCalledWith(expect.objectContaining({ type: 'success' }));
    const link = root.querySelector('a')!;
    expect(link.textContent).toContain('43');
    expect(link.getAttribute('rel')).toContain('noopener');
  });

  it('shows the status as text and an icon, not colour alone', async () => {
    const { root } = await mount(TRACKER, [TICKET]);
    expect(root.querySelector('a')!.getAttribute('href')).toBe(TICKET.url);
    expect(root.textContent).toContain('Active');
    expect(root.querySelector('tm-pill mat-icon')).not.toBeNull();
  });

  it('shows a failed status check', async () => {
    const { root } = await mount(TRACKER, [{ ...TICKET, lastError: 'the tracker did not accept the credentials' }]);
    expect(root.querySelector('[role=status]')!.textContent).toContain('did not accept the credentials');
  });

  it('reports a failed create without adding a ticket', async () => {
    const { fixture, root, api, toasts } = await mount(TRACKER, []);
    api.createTicket.mockRejectedValueOnce(new ApiError('the tracker refused access', 502));
    [...root.querySelectorAll('button')].find(b => b.textContent?.includes('Create ticket'))!.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(toasts.show).toHaveBeenCalledWith({ message: 'the tracker refused access', type: 'error' });
    expect(root.querySelector('a')).toBeNull();
  });

  it('unlinks after a confirmation', async () => {
    const { fixture, root, api, confirm } = await mount(TRACKER, [TICKET]);
    root.querySelector<HTMLButtonElement>('button[aria-label="Unlink the ticket"]')!.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(confirm.danger).toHaveBeenCalled();
    expect(api.removeTicket).toHaveBeenCalledWith('p1', 't1');
    expect(root.querySelector('a')).toBeNull();
  });

  it('does nothing for a control that is not saved yet', async () => {
    const { fixture, root } = await mount(TRACKER, []);
    fixture.componentRef.setInput('targetId', undefined);
    fixture.detectChanges();
    expect(root.querySelector('section')).toBeNull();
  });

  it('finds a control by its own id, not a threat of the same id', async () => {
    const { root } = await mount(TRACKER, [{ ...TICKET, threatId: undefined, controlId: 'ctl1' }], 'control');
    expect(root.querySelector('a')).not.toBeNull();
  });
});
