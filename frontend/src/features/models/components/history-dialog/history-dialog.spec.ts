import { CUSTOM_ELEMENTS_SCHEMA } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { IxActiveModal, IxModule } from '@siemens/ix-angular';
import { ApiError } from '../../../../core/api/api-error';
import { ModelComparison, OrgApi } from '../../../../core/api/org-api';
import { ConfirmService } from '../../../../core/ui/confirm';
import { diffLines, HistoryDialogComponent } from './history-dialog';

// Importing iX registers its custom elements, which upgrade in jsdom and observe
// visibility, an API jsdom does not have.
beforeAll(() => {
  class NoIntersectionObserver {
    observe(): void { /* jsdom has no layout */ }
    unobserve(): void { /* nothing observed */ }
    disconnect(): void { /* nothing observed */ }
    takeRecords(): [] { return []; }
  }
  (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver ??= NoIntersectionObserver;
});

const EMPTY = { added: [], removed: [], changed: [] };
const COMPARISON: ModelComparison = {
  meta: { fields: ['name'] },
  states: { added: [{ id: 'c', name: 'Cart' }], removed: [], changed: [{ before: { id: 'a', name: 'A' }, after: { id: 'a', name: 'Start' }, fields: ['name'] }] },
  transitions: { ...EMPTY, removed: [{ id: 't', event: 'pay', from: 'a', to: 'b' }] },
  variables: EMPTY,
};

describe('diffLines', () => {
  it('turns a comparison into readable lines, the model change first', () => {
    expect(diffLines(COMPARISON).map(l => `${l.kind}: ${l.text}`)).toEqual([
      'changed: Model changed: name',
      "added: State 'Cart' added",
      "changed: State 'Start' changed: name",
      "removed: Transition 'pay' removed",
    ]);
    expect(diffLines({ meta: { fields: [] }, states: EMPTY, transitions: EMPTY, variables: EMPTY })).toEqual([]);
  });
});

describe('HistoryDialogComponent', () => {
  async function render(overrides: Partial<Record<string, unknown>> = {}, answer = true) {
    const api = {
      modelVersions: vi.fn(async () => [
        { version: 3, createdAt: '2026-11-01T10:00:00Z', summary: 'State added' },
        { version: 2, createdAt: '2026-10-01T10:00:00Z' },
      ]),
      compareVersions: vi.fn(async () => COMPARISON),
      restoreVersion: vi.fn(async () => ({})),
      ...overrides,
    };
    const modal = { data: { modelId: 'm1', modelName: 'Login' }, close: vi.fn(), dismiss: vi.fn() };
    const confirm = { danger: vi.fn(async () => answer) };
    TestBed.configureTestingModule({
      imports: [HistoryDialogComponent],
      providers: [
        { provide: OrgApi, useValue: api },
        { provide: IxActiveModal, useValue: modal },
        { provide: ConfirmService, useValue: confirm },
      ],
    });
    TestBed.overrideComponent(HistoryDialogComponent, {
      remove: { imports: [IxModule] },
      add: { schemas: [CUSTOM_ELEMENTS_SCHEMA] },
    });
    const f = TestBed.createComponent(HistoryDialogComponent);
    f.detectChanges();
    await f.whenStable();
    f.detectChanges();
    return { f, c: f.componentInstance, api, modal, confirm, root: f.nativeElement as HTMLElement };
  }

  it('lists the versions and compares one with the current model', async () => {
    const { f, c, api, root } = await render();
    expect(root.querySelectorAll('tbody tr')).toHaveLength(2);
    await c.compare(2);
    f.detectChanges();
    expect(api.compareVersions).toHaveBeenCalledWith('m1', 2);
    expect(root.querySelector('#hist-cmp')!.textContent).toContain('Version 2');
    expect(root.textContent).toContain("State 'Cart' added");
  });

  it('restores only after confirming, then closes so the editor reloads', async () => {
    const declined = await render({}, false);
    await declined.c.restore(2);
    expect(declined.api.restoreVersion).not.toHaveBeenCalled();
    TestBed.resetTestingModule();

    const { c, api, modal, confirm } = await render();
    await c.restore(2);
    expect(confirm.danger).toHaveBeenCalledWith('Restore version 2?', expect.any(String), 'Restore');
    expect(api.restoreVersion).toHaveBeenCalledWith('m1', 2);
    expect(modal.close).toHaveBeenCalledWith({ restored: true });
  });

  it('shows the reason when something fails and stays open', async () => {
    const { f, c, modal, root } = await render({
      restoreVersion: vi.fn(async () => { throw new ApiError('Version is gone.', 404); }),
    });
    await c.restore(2);
    f.detectChanges();
    expect(modal.close).not.toHaveBeenCalled();
    expect(root.querySelector('ix-message-bar')!.textContent).toContain('Version is gone.');
    c.close();
    expect(modal.dismiss).toHaveBeenCalledWith(null);
  });
});
