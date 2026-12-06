import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ArchitectureTasks, ThreatModelApi } from '../../../../core/api/threat-model-api';
import { ConfirmService } from '../../../../core/ui/confirm';
import { ThreatModelStore } from '../../state/threat-model.store';
import { WorkspaceNav } from '../../state/workspace-nav';
import { TasksTabComponent } from './tasks-tab';

const tasks: ArchitectureTasks = {
  rulesetVersion: 1, open: 1, done: 1, dismissed: 1,
  tasks: [
    { ruleId: 'DB-BACKUP', componentId: 'c1', title: 'Add a backup for the database', hint: 'Draw the backup.', status: 'open' },
    { ruleId: 'DATA-ZONE', componentId: 'c1', title: 'Put the data store in an internal zone', hint: 'h', status: 'done' },
    { ruleId: 'CRITICALITY', componentId: 'c1', title: 'Set the criticality', hint: 'h', status: 'dismissed', reason: 'Not needed' },
  ],
};

async function mount() {
  const api = {
    driftLast: vi.fn(async () => ({ comparedAt: '2026-12-06T10:00:00Z', sourceFormat: 'csv', added: 1, removed: 0, changed: 0, findings: [{ change: 'added', kind: 'component', name: 'Queue' }] })),
    componentTypes: vi.fn(async (q: string) => [{ type: 'cache', label: 'Cache', layer: 'data', examples: q ? ['Redis'] : [] }]),
  };
  const store = {
    model: signal({ id: 'tm1' }), tasks: signal(tasks), components: signal([{ id: 'c1', name: 'DB' }]),
    dismissTask: vi.fn(async () => undefined), save: vi.fn(async () => ({})),
  };
  const confirm = { reason: vi.fn(async () => 'Same host') };
  TestBed.configureTestingModule({
    providers: [
      { provide: ThreatModelApi, useValue: api }, { provide: ThreatModelStore, useValue: store },
      { provide: ConfirmService, useValue: confirm }, { provide: WorkspaceNav, useValue: { go: vi.fn() } },
    ],
  });
  const fixture = TestBed.createComponent(TasksTabComponent);
  await fixture.whenStable();
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  return { fixture, root, store, confirm };
}

describe('TasksTabComponent', () => {
  it('shows the open tasks of a component with their state in words', async () => {
    const { root } = await mount();
    expect(root.textContent).toContain('1 open, 1 done, 1 dismissed');
    expect(root.textContent).toContain('Add a backup for the database');
    expect(root.textContent).toContain('Open');
    expect(root.textContent).not.toContain('Set the criticality');
  });

  it('lists the unmodelled changes of the last comparison', async () => {
    const { root } = await mount();
    expect(root.textContent).toContain('Unmodelled changes');
    expect(root.textContent).toContain('added component: Queue');
  });

  it('dismisses with a reason', async () => {
    const { fixture, root, store } = await mount();
    root.querySelector<HTMLButtonElement>('[aria-label^="Dismiss Add a backup"]')!.click();
    await fixture.whenStable();
    expect(store.dismissTask).toHaveBeenCalledWith('DB-BACKUP', 'c1', 'Same host');
  });

  it('reopens a dismissed task', async () => {
    const { fixture, root, store } = await mount();
    [...root.querySelectorAll('button')].find(b => b.textContent === 'Dismissed')!.click();
    fixture.detectChanges();
    root.querySelector<HTMLButtonElement>('[aria-label^="Reopen Set the criticality"]')!.click();
    await fixture.whenStable();
    expect(store.dismissTask).toHaveBeenCalledWith('CRITICALITY', 'c1', null);
  });

  it('adds a component of a palette type with a free name', async () => {
    const { fixture, root, store } = await mount();
    root.querySelector<HTMLButtonElement>('[aria-label="Add Cache"]')!.click();
    await fixture.whenStable();
    expect(store.save).toHaveBeenCalledWith('components', { name: 'Cache', type: 'cache' });
  });
});
