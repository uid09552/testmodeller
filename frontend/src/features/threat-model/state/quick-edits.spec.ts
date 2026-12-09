import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';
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
