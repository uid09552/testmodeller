import { TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { ToastService } from './toast';

describe('ToastService', () => {
  function open() {
    const onAction = vi.fn(() => ({ subscribe: (f: () => void) => f() }));
    const openFn = vi.fn(() => ({ onAction }));
    TestBed.configureTestingModule({ providers: [{ provide: MatSnackBar, useValue: { open: openFn } }] });
    return { toast: TestBed.inject(ToastService), openFn };
  }

  it('keeps an error until it is dismissed and lets the others go by themselves', () => {
    const { toast, openFn } = open();
    toast.show({ message: 'Saved.', type: 'success' });
    toast.show({ message: 'Could not save.', type: 'error' });
    const durations = (openFn.mock.calls as unknown as [string, string, { duration: number }][]).map(c => c[2].duration);
    expect(durations).toEqual([5000, 0]);
  });

  it('offers an action such as Undo, keeps the toast and runs it on click', () => {
    const { toast, openFn } = open();
    const run = vi.fn();
    toast.show({ message: 'Deleted THR-1.', type: 'success', action: { label: 'Undo', run } });
    const call = (openFn.mock.calls as unknown as [string, string, { duration: number }][])[0];
    expect(call[1]).toBe('Undo');
    expect(call[2].duration).toBe(0);
    expect(run).toHaveBeenCalledOnce();
  });
});
