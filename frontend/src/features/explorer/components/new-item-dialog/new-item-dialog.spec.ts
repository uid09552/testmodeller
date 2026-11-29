import { CUSTOM_ELEMENTS_SCHEMA } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { IxActiveModal, IxModule } from '@siemens/ix-angular';
import { NewItemDialogComponent } from './new-item-dialog';

// Importing iX registers custom elements that observe visibility, an API jsdom does not have.
beforeAll(() => {
  class NoIntersectionObserver {
    observe(): void { /* jsdom has no layout */ }
    unobserve(): void { /* nothing observed */ }
    disconnect(): void { /* nothing observed */ }
    takeRecords(): [] { return []; }
  }
  (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver ??= NoIntersectionObserver;
});

describe('NewItemDialogComponent', () => {
  const modal = { data: { kind: 'feature' }, close: vi.fn(), dismiss: vi.fn() };

  function mount() {
    TestBed.overrideComponent(NewItemDialogComponent, {
      remove: { imports: [IxModule] }, add: { schemas: [CUSTOM_ELEMENTS_SCHEMA] },
    });
    TestBed.configureTestingModule({ providers: [{ provide: IxActiveModal, useValue: modal }] });
    const fixture = TestBed.createComponent(NewItemDialogComponent);
    fixture.detectChanges();
    return fixture;
  }

  beforeEach(() => { modal.close.mockClear(); modal.dismiss.mockClear(); });

  it('refuses an empty name and says what to do', () => {
    const f = mount();
    f.componentInstance.create();
    f.detectChanges();
    expect(modal.close).not.toHaveBeenCalled();
    expect(f.nativeElement.querySelector('ix-input').invalidText).toBe('Enter a name to create the feature.');
  });

  it('closes with the trimmed name', () => {
    const f = mount();
    f.componentInstance.setName(new CustomEvent('valueChange', { detail: '  Login  ' }));
    f.componentInstance.create();
    expect(modal.close).toHaveBeenCalledWith('Login');
  });

  it('dismisses on cancel', () => {
    mount().componentInstance.cancel();
    expect(modal.dismiss).toHaveBeenCalled();
  });
});
