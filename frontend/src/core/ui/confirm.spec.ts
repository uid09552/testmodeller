import { TestBed } from '@angular/core/testing';
import { ConfirmService } from './confirm';
import { byText, typeInto } from './testing';

const settle = () => new Promise(r => setTimeout(r));
const dialog = () => document.querySelector<HTMLElement>('tm-reason-dialog')!;

describe('ConfirmService.reason', () => {
  afterEach(() => document.querySelector('.cdk-overlay-container')?.replaceChildren());

  it('needs a reason before the action is offered and returns it trimmed', async () => {
    const answer = TestBed.inject(ConfirmService).reason('Dismiss 2 threats', 'Say why.', 'Dismiss', 'Reason for dismissing');
    TestBed.tick();
    await settle();
    expect(dialog().textContent).toContain('Dismiss 2 threats');
    const submit = byText<HTMLButtonElement>(dialog(), 'button', 'Dismiss');
    expect(submit.disabled).toBe(true);
    typeInto(dialog(), 'Reason for dismissing', '  behind CDN ');
    TestBed.tick();
    expect(submit.disabled).toBe(false);
    submit.click();
    expect(await answer).toBe('behind CDN');
  });

  it('answers null on Cancel', async () => {
    const answer = TestBed.inject(ConfirmService).reason('Dismiss', 'Say why.', 'Dismiss');
    TestBed.tick();
    await settle();
    byText(dialog(), 'button', 'Cancel').click();
    expect(await answer).toBeNull();
  });
});

describe('ConfirmService.danger', () => {
  afterEach(() => document.querySelector('.cdk-overlay-container')?.replaceChildren());

  it('gives the first focus to Cancel, so Enter never deletes by accident; a neutral question focuses its action', async () => {
    const svc = TestBed.inject(ConfirmService);
    const answer = svc.danger('Delete?', 'Delete threat THR-1?');
    TestBed.tick();
    await settle();
    const box = () => document.querySelector<HTMLElement>('tm-confirm-dialog')!;
    expect(byText(box(), 'button', 'Cancel').hasAttribute('cdkFocusInitial')).toBe(true);
    expect(byText(box(), 'button', 'Delete').hasAttribute('cdkFocusInitial')).toBe(false);
    byText(box(), 'button', 'Cancel').click();
    expect(await answer).toBe(false);

    const neutral = svc.ask('Restore?', 'Restore the baseline?', 'Restore');
    TestBed.tick();
    await settle();
    expect(byText(box(), 'button', 'Restore').hasAttribute('cdkFocusInitial')).toBe(true);
    byText(box(), 'button', 'Restore').click();
    expect(await neutral).toBe(true);
  });
});
