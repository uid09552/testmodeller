import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { settle, typeInto } from '../../../../core/ui/testing';
import { NewItemDialogComponent } from './new-item-dialog';

describe('NewItemDialogComponent', () => {
  const ref = { close: vi.fn() };

  function mount() {
    TestBed.configureTestingModule({
      providers: [
        { provide: MatDialogRef, useValue: ref },
        { provide: MAT_DIALOG_DATA, useValue: { kind: 'feature' } },
      ],
    });
    const fixture = TestBed.createComponent(NewItemDialogComponent);
    fixture.detectChanges();
    return fixture;
  }

  const button = (root: HTMLElement, label: string) =>
    [...root.querySelectorAll('button')].find(b => b.textContent?.includes(label))!;

  beforeEach(() => ref.close.mockClear());

  it('refuses an empty name and says what to do', async () => {
    const f = mount();
    button(f.nativeElement, 'Create feature').click();
    await settle(f);
    expect(ref.close).not.toHaveBeenCalled();
    expect(f.nativeElement.querySelector('mat-error')?.textContent?.trim()).toBe('Enter a name to create the feature.');
  });

  it('closes with the trimmed name', () => {
    const f = mount();
    typeInto(f.nativeElement, 'Name of the feature', '  Login  ');
    button(f.nativeElement, 'Create feature').click();
    expect(ref.close).toHaveBeenCalledWith('Login');
  });

  it('dismisses on cancel', () => {
    const f = mount();
    button(f.nativeElement, 'Cancel').click();
    expect(ref.close).toHaveBeenCalledWith();
  });
});
