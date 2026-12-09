import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';
import { ConfirmService } from '../../../core/ui/confirm';
import { ToastService } from '../../../core/ui/toast';
import { QuickEdits } from './quick-edits';
import { ThreatModelStore } from './threat-model.store';

describe('QuickEdits.duplicateAs', () => {
  it('saves the copy as given and says so', async () => {
    const save = vi.fn().mockResolvedValue({});
    const show = vi.fn();
    TestBed.configureTestingModule({
      providers: [{ provide: ThreatModelStore, useValue: { save } }, { provide: ToastService, useValue: { show } }],
    });
    const quick = TestBed.runInInjectionContext(() => new QuickEdits());
    const action = quick.duplicateAs('threats', { title: 'Spoofing (copy)' } as never, 'a copy of T-1');
    expect(action.label).toBe('Duplicate');
    await action.run!();
    expect(save).toHaveBeenCalledWith('threats', { title: 'Spoofing (copy)' });
    expect(show).toHaveBeenCalledWith({ message: 'Created a copy of T-1.', type: 'success' });
  });
});

describe('QuickEdits.removeMany', () => {
  function setup(remove: ReturnType<typeof vi.fn>) {
    const show = vi.fn();
    TestBed.configureTestingModule({
      providers: [
        { provide: ThreatModelStore, useValue: { remove } },
        { provide: ToastService, useValue: { show } },
        { provide: ConfirmService, useValue: { danger: vi.fn().mockResolvedValue(true) } },
      ],
    });
    return { show, quick: TestBed.runInInjectionContext(() => new QuickEdits()) };
  }

  it('deletes every id once and reports the count', async () => {
    const remove = vi.fn().mockResolvedValue(undefined);
    const { show, quick } = setup(remove);
    await quick.removeMany('assets', ['a', 'b'], 'assets').run!();
    expect(remove).toHaveBeenCalledTimes(2);
    expect(show).toHaveBeenCalledWith({ message: '2 assets deleted.', type: 'success' });
  });

  it('keeps going when one fails and says how many did not go', async () => {
    const remove = vi.fn().mockRejectedValueOnce(new Error('x')).mockResolvedValue(undefined);
    const { show, quick } = setup(remove);
    await quick.removeMany('assets', ['a', 'b', 'c'], 'assets').run!();
    expect(show.mock.calls[0][0].type).toBe('warning');
    expect(show.mock.calls[0][0].message).toContain('2 of 3 assets deleted, 1 could not be');
  });
});
