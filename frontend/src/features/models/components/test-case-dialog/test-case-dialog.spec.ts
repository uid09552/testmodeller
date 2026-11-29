import { CUSTOM_ELEMENTS_SCHEMA } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { IxModule } from '@siemens/ix-angular';
import { TestCaseDialogComponent } from './test-case-dialog';
import { StateTest } from '../../state/model-editor.store';

// Importing iX registers its custom elements, which observe visibility, an API jsdom lacks.
beforeAll(() => {
  class NoIntersectionObserver {
    observe(): void { /* jsdom has no layout */ }
    unobserve(): void { /* nothing observed */ }
    disconnect(): void { /* nothing observed */ }
    takeRecords(): [] { return []; }
  }
  (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver ??= NoIntersectionObserver;
});

const TEST: StateTest = {
  id: 't1', seq: 1, name: 'Valid login', category: 'unit', polarity: 'positive',
  given: 'a user', when: 'they log in', then: 'they see home',
};

describe('TestCaseDialogComponent', () => {
  let fixture: ReturnType<typeof TestBed.createComponent<TestCaseDialogComponent>>;
  let root: HTMLElement;
  let cancels: number;
  let saves: number;
  let shown: number;

  beforeEach(async () => {
    shown = 0;
    (HTMLElement.prototype as unknown as { showModal: () => void }).showModal = () => { shown++; };
    await TestBed.configureTestingModule({ imports: [TestCaseDialogComponent] }).compileComponents();
    // The iX wrappers start real web components; here they are inert elements.
    TestBed.overrideComponent(TestCaseDialogComponent, {
      remove: { imports: [IxModule] },
      add: { schemas: [CUSTOM_ELEMENTS_SCHEMA] },
    });
    fixture = TestBed.createComponent(TestCaseDialogComponent);
    fixture.componentRef.setInput('test', TEST);
    cancels = 0;
    saves = 0;
    fixture.componentInstance.cancelled.subscribe(() => cancels++);
    fixture.componentInstance.save.subscribe(() => saves++);
    fixture.detectChanges();
    await fixture.whenStable();
    root = fixture.nativeElement;
  });

  const button = (label: string) =>
    [...root.querySelectorAll<HTMLElement>('ix-button')].find(b => b.textContent?.trim() === label)!;

  const invalid = (sel: string) => (root.querySelector(sel) as unknown as { invalidText: string }).invalidText;

  it('opens the modal when it renders', () => {
    expect(shown).toBe(1);
  });

  it('cannot be dismissed by Escape or the backdrop (the draft is kept)', () => {
    const modal = root.querySelector('ix-modal') as unknown as { beforeDismiss: () => boolean };
    expect(modal.beforeDismiss()).toBe(false);
    expect(cancels).toBe(0);
  });

  it('has Cancel (secondary) before Save (primary) and one primary button', () => {
    const buttons = [...root.querySelectorAll('ix-modal-footer ix-button')];
    expect(buttons.map(b => b.textContent?.trim())).toEqual(['Cancel', 'Save test case']);
    expect(buttons.map(b => b.getAttribute('variant'))).toEqual(['secondary', 'primary']);
  });

  it('closes via Cancel', () => {
    button('Cancel').click();
    expect(cancels).toBe(1);
  });

  it('saves a valid draft', () => {
    button('Save test case').click();
    expect(saves).toBe(1);
  });

  it('does not save without a name and says what is missing after the attempt', () => {
    fixture.componentInstance.setName('  ');
    button('Save test case').click();
    fixture.detectChanges();
    expect(saves).toBe(0);
    expect(invalid('.tcd__name')).toContain('Enter a name');
  });

  it('flags a bad link only after the field was left', () => {
    fixture.componentInstance.setImplementationUrl('not a url');
    fixture.detectChanges();
    expect(invalid('.tcd__link-input')).toBe('');
    fixture.componentInstance.implementationTouched.set(true);
    fixture.detectChanges();
    expect(invalid('.tcd__link-input')).toContain('http(s) URL');
  });
});
