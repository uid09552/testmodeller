import { CUSTOM_ELEMENTS_SCHEMA } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  IxActiveModal, IxButton, IxInput, IxMessageBar, IxModalContent, IxModalFooter, IxModalHeader,
  IxSelect, IxSelectItem,
} from '@siemens/ix-angular/standalone';
import { RecordResultDialogComponent, RecordResultDialogData } from './record-result-dialog';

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

describe('RecordResultDialogComponent', () => {
  function render(save: RecordResultDialogData['save']) {
    const modal = { data: { heading: 'SEC-2 Deny access', save }, close: vi.fn(), dismiss: vi.fn() };
    TestBed.configureTestingModule({
      imports: [RecordResultDialogComponent],
      providers: [{ provide: IxActiveModal, useValue: modal }],
    });
    TestBed.overrideComponent(RecordResultDialogComponent, {
      remove: { imports: [IxButton, IxInput, IxMessageBar, IxModalContent, IxModalFooter, IxModalHeader, IxSelect, IxSelectItem] },
      add: { schemas: [CUSTOM_ELEMENTS_SCHEMA] },
    });
    const f = TestBed.createComponent(RecordResultDialogComponent);
    f.detectChanges();
    return { f, c: f.componentInstance, modal, root: f.nativeElement as HTMLElement };
  }
  const ev = (detail: unknown) => new CustomEvent('valueChange', { detail });

  it('offers the three outcomes and saves the chosen one with a trimmed note, then closes', async () => {
    const save = vi.fn(async () => undefined);
    const { c, modal, root } = render(save);
    expect(root.querySelectorAll('ix-select-item')).toHaveLength(3);
    expect(root.querySelector('ix-modal-header')!.textContent).toContain('SEC-2');
    c.setOutcome(ev('failed'));
    c.setNote(ev('  IDOR on /customers/{id}  '));
    await c.record();
    expect(save).toHaveBeenCalledWith('failed', 'IDOR on /customers/{id}');
    expect(modal.close).toHaveBeenCalledWith(true);
  });

  it('sends no note when it is blank, ignores an unknown outcome and stays open on failure', async () => {
    const save = vi.fn(async () => { throw new Error('boom'); });
    const { f, c, modal, root } = render(save);
    c.setOutcome(ev('nonsense'));
    c.setNote(ev('   '));
    await c.record();
    f.detectChanges();
    expect(save).toHaveBeenCalledWith('passed', undefined);
    expect(modal.close).not.toHaveBeenCalled();
    expect(root.querySelector('ix-message-bar')).not.toBeNull();
    c.cancel();
    expect(modal.dismiss).toHaveBeenCalledWith(false);
  });
});
