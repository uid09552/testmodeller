import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { byText, fieldByLabel, openDialog, settle, typeInto } from '../../../../core/ui/testing';
import { TestCaseDialogComponent } from './test-case-dialog';
import { StateTest } from '../../state/model-editor.store';

const TEST: StateTest = {
  id: 't1', seq: 1, name: 'Valid login', category: 'unit', polarity: 'positive',
  given: 'a user', when: 'they log in', then: 'they see home',
};

describe('TestCaseDialogComponent', () => {
  let fixture: ReturnType<typeof TestBed.createComponent<TestCaseDialogComponent>>;
  let cancels: number;
  let saves: number;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [TestCaseDialogComponent],
    }).compileComponents();
    fixture = TestBed.createComponent(TestCaseDialogComponent);
    fixture.componentRef.setInput('test', TEST);
    cancels = 0;
    saves = 0;
    fixture.componentInstance.cancelled.subscribe(() => cancels++);
    fixture.componentInstance.save.subscribe(() => saves++);
    fixture.detectChanges();
    await settle(fixture);
  });

  afterEach(() => fixture.destroy());

  // The dialog's view belongs to the overlay: it is refreshed by the application tick, not the fixture.
  const refresh = async () => { await settle(fixture, 1); TestBed.inject(ApplicationRef).tick(); TestBed.inject(ApplicationRef).tick(); };
  const dialog = () => openDialog()!;
  const button = (label: string) => byText(dialog(), 'button', label);
  const fieldError = (label: string) => fieldByLabel(dialog(), label).querySelector('mat-error')?.textContent?.trim() ?? '';

  it('opens the dialog when it renders and closes it when it is removed', async () => {
    expect(openDialog()).toBeTruthy();
    fixture.destroy();
    for (let i = 0; i < 20 && openDialog(); i++) await new Promise(r => setTimeout(r, 50));
    expect(openDialog()).toBeNull();
  });

  it('cannot be dismissed by Escape or the backdrop (the draft is kept)', async () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    dialog().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle(fixture, 1);
    (document.querySelector('.cdk-overlay-backdrop') as HTMLElement).click();
    await settle(fixture, 1);
    expect(openDialog()).toBeTruthy();
    expect(cancels).toBe(0);
  });

  it('has Cancel (outlined) before Save (filled) and one filled button', () => {
    const buttons = [...dialog().querySelectorAll('mat-dialog-actions button')];
    expect(buttons.map(b => b.textContent?.trim())).toEqual(['Cancel', 'Save test case']);
    expect(buttons.map(b => b.getAttribute('matButton'))).toEqual(['outlined', 'filled']);
  });

  it('closes via Cancel', () => {
    button('Cancel').click();
    expect(cancels).toBe(1);
  });

  it('saves a valid draft', () => {
    button('Save test case').click();
    expect(saves).toBe(1);
  });

  it('does not save without a name and says what is missing after the attempt', async () => {
    typeInto(dialog(), 'Scenario name', '  ', true);
    expect(fieldError('Scenario name')).toBe('');
    button('Save test case').click();
    await refresh();
    expect(saves).toBe(0);
    expect(fieldError('Scenario name')).toContain('Enter a name');
  });

  it('flags a bad link only after the field was left', async () => {
    typeInto(dialog(), 'Implementation', 'not a url');
    await refresh();
    expect(fieldError('Implementation')).toBe('');
    fixture.componentInstance.implementationTouched.set(true);
    await refresh();
    expect(fieldError('Implementation')).toContain('http(s) URL');
  });
});
