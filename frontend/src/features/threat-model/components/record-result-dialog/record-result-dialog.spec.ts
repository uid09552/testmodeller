import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { byText, optionsOf, pickOption, settle, typeInto } from '../../../../core/ui/testing';
import { RecordResultDialogComponent, RecordResultDialogData } from './record-result-dialog';

describe('RecordResultDialogComponent', () => {
  function render(save: RecordResultDialogData['save']) {
    const ref = { close: vi.fn() };
    TestBed.configureTestingModule({
      imports: [RecordResultDialogComponent],
      providers: [
        { provide: MatDialogRef, useValue: ref },
        { provide: MAT_DIALOG_DATA, useValue: { heading: 'SEC-2 Deny access', save } },
      ],
    });
    const f = TestBed.createComponent(RecordResultDialogComponent);
    f.detectChanges();
    return { f, c: f.componentInstance, ref, root: f.nativeElement as HTMLElement };
  }

  it('offers the three outcomes and saves the chosen one with a trimmed note, then closes', async () => {
    const save = vi.fn(async () => undefined);
    const { f, ref, root } = render(save);
    expect(await optionsOf(f, 'Outcome')).toHaveLength(3);
    expect(root.querySelector('[mat-dialog-title]')!.textContent).toContain('SEC-2');
    await pickOption(f, 'Outcome', 'Failed');
    typeInto(root, 'Note', '  IDOR on /customers/{id}  ');
    byText(root, 'button', 'Record').click();
    await settle(f);
    expect(save).toHaveBeenCalledWith('failed', 'IDOR on /customers/{id}');
    expect(ref.close).toHaveBeenCalledWith(true);
  });

  it('sends no note when it is blank, ignores an unknown outcome and stays open on failure', async () => {
    const save = vi.fn(async () => { throw new Error('boom'); });
    const { f, c, ref, root } = render(save);
    c.setOutcome({ value: 'nonsense' });
    typeInto(root, 'Note', '   ');
    await c.record();
    f.detectChanges();
    expect(save).toHaveBeenCalledWith('passed', undefined);
    expect(ref.close).not.toHaveBeenCalled();
    expect(root.querySelector('tm-message-bar')).not.toBeNull();
    byText(root, 'button', 'Cancel').click();
    expect(ref.close).toHaveBeenCalledWith(false);
  });
});
