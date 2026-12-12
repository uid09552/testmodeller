import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { Notification, NotificationsApi } from '../../api/notifications-api';
import { axeViolations } from '../../../testing/axe';
import { linkOf, NotificationsComponent } from './notifications';

const THREAT: Notification = {
  key: 'acceptance:t1:2026-12-20', kind: 'acceptance_expiring', projectId: 'p1', projectName: 'Shop', refId: 't1',
  threatModelId: 'm1', title: 'Spoofed session', owner: 'dev', date: '2026-12-20', read: false,
};
const ACTION: Notification = {
  key: 'action:a1:2026-12-01', kind: 'dr_action_overdue', projectId: 'p1', projectName: 'Shop', refId: 'a1',
  title: 'Patch the failover', date: '2026-12-01', read: true,
};

async function mount(items: Notification[], unread = items.filter(i => !i.read).length) {
  TestBed.resetTestingModule();
  const api = {
    list: vi.fn(async () => ({ unread, total: items.length, items })),
    markRead: vi.fn(async () => ({ unread: 0, total: items.length, items: items.map(i => ({ ...i, read: true })) })),
  };
  const navigate = vi.fn(async () => true);
  TestBed.configureTestingModule({
    providers: [{ provide: NotificationsApi, useValue: api }, { provide: Router, useValue: { navigate } }],
  });
  const fixture = TestBed.createComponent(NotificationsComponent);
  await fixture.whenStable();
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const bell = root.querySelector<HTMLButtonElement>('button')!;
  return { fixture, root, api, navigate, bell };
}

describe('NotificationsComponent', () => {
  it('names the unread count on the bell in text, not only in a badge', async () => {
    const { bell } = await mount([THREAT, ACTION]);
    expect(bell.getAttribute('aria-label')).toBe('Notifications, 1 unread');
    const none = await mount([ACTION], 0);
    expect(none.bell.getAttribute('aria-label')).toBe('Notifications, none unread');
  });

  it('lists the items in the menu, opens the right page and marks the item read', async () => {
    const { fixture, bell, api, navigate } = await mount([THREAT, ACTION]);
    bell.click();
    fixture.detectChanges();
    const items = [...document.querySelectorAll<HTMLButtonElement>('.mat-mdc-menu-item')];
    expect(items.map(i => i.textContent)).toEqual(
      expect.arrayContaining([expect.stringContaining('Spoofed session'), expect.stringContaining('Patch the failover')]));
    expect(items[0].textContent).toContain('Unread');
    items[0].click();
    await fixture.whenStable();
    expect(navigate).toHaveBeenCalledWith(['/threat-modeling', 'p1', 'threats'], { queryParams: { select: 't1' } });
    expect(api.markRead).toHaveBeenCalledWith({ keys: [THREAT.key] });
  });

  it('says so when nothing needs attention and has no accessibility violations', async () => {
    const { fixture, bell, root } = await mount([]);
    bell.click();
    fixture.detectChanges();
    expect(document.body.textContent).toContain('Nothing needs your attention.');
    expect(await axeViolations(root)).toEqual([]);
  });

  it('links each kind to its page', () => {
    expect(linkOf(ACTION)).toEqual(['/disaster-recovery', 'p1', 'action-items']);
    expect(linkOf({ ...ACTION, kind: 'proposals_waiting' })).toEqual(['/explorer']);
  });
});
