import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { DrFormDialogComponent, DrFormData } from './dr-form-dialog';
import { KINDS } from '../state/dr-config';

describe('DrFormDialogComponent', () => {
  function open(data: Partial<DrFormData>) {
    const modal = { data: { heading: 'New', action: 'Create', fields: [], values: {}, refs: {},
      save: vi.fn().mockResolvedValue(undefined), ...data } as DrFormData, close: vi.fn() };
    TestBed.configureTestingModule({
      imports: [DrFormDialogComponent],
      providers: [{ provide: MatDialogRef, useValue: modal }, { provide: MAT_DIALOG_DATA, useValue: modal.data }],
    });
    const f = TestBed.createComponent(DrFormDialogComponent);
    f.detectChanges();
    return { f, modal, cmp: f.componentInstance };
  }

  it('does not save while a required field is empty', async () => {
    const { cmp, modal } = open({ fields: KINDS['elements'].fields });
    await cmp.submit();
    expect(cmp.error()).toContain('Name');
    expect(modal.data.save).not.toHaveBeenCalled();
  });

  it('saves the typed values and closes', async () => {
    const { cmp, modal } = open({ fields: KINDS['elements'].fields });
    cmp.set('name', 'db');
    cmp.set('rtoMinutes', '30');
    await cmp.submit();
    expect(modal.data.save).toHaveBeenCalledWith({ name: 'db', rtoMinutes: 30 });
    expect(modal.close).toHaveBeenCalledWith(true);
  });

  it('shows the server message and stays open when saving fails', async () => {
    const { cmp, modal } = open({
      fields: KINDS['elements'].fields,
      save: vi.fn().mockRejectedValue(new Error('rtoMinutes: exceeds the IT service')),
    });
    cmp.set('name', 'db');
    await cmp.submit();
    expect(cmp.error()).toBe('rtoMinutes: exceeds the IT service');
    expect(modal.close).not.toHaveBeenCalled();
  });

  it('keeps step order and drops nothing when editing a runbook', async () => {
    const { cmp, modal } = open({
      fields: KINDS['runbooks'].fields,
      values: { name: 'R', steps: [{ id: 'a', title: 'one' }, { id: 'b', title: 'two' }] },
    });
    cmp.move(1, -1);
    await cmp.submit();
    const body = (modal.data.save as ReturnType<typeof vi.fn>).mock.calls[0][0] as { steps: { title: string; id?: string }[] };
    expect(body.steps.map(s => s.title)).toEqual(['two', 'one']);
    expect(body.steps[0].id).toBe('b');
  });

  it('marks a required field invalid once it was left, and all of them after a failed submit', async () => {
    const { cmp } = open({ fields: KINDS['elements'].fields });
    const name = KINDS['elements'].fields[0];
    expect(cmp.isInvalid(name)).toBe(false);
    cmp.touch('name');
    expect(cmp.isInvalid(name)).toBe(true);
    cmp.set('name', 'db');
    expect(cmp.isInvalid(name)).toBe(false);
    cmp.set('name', '');
    await cmp.submit();
    expect(cmp.submitted()).toBe(true);
    expect(cmp.isInvalid(name)).toBe(true);
    expect(cmp.error()).toBe('Fill in the required field: Name.');
  });

  it('names the step that has no title', async () => {
    const { cmp, modal } = open({
      fields: KINDS['runbooks'].fields,
      values: { name: 'R', steps: [{ id: 'a', title: 'one' }, { id: 'b', title: '' }] },
    });
    await cmp.submit();
    expect(cmp.error()).toBe('Step 2 needs a title.');
    expect(modal.data.save).not.toHaveBeenCalled();
  });

  it('submits on Enter in a single-line field, but not in a textarea', async () => {
    const { cmp, modal } = open({ fields: KINDS['elements'].fields });
    cmp.set('name', 'db');
    const input = document.createElement('input');
    const area = document.createElement('textarea');
    const keep = vi.fn();
    cmp.enter({ target: area, preventDefault: keep } as unknown as Event);
    expect(modal.data.save).not.toHaveBeenCalled();
    cmp.enter({ target: input, preventDefault: keep } as unknown as Event);
    await Promise.resolve();
    await Promise.resolve();
    expect(modal.data.save).toHaveBeenCalledWith({ name: 'db' });
  });
});

describe('DrFormDialogComponent template', () => {
  it('renders a labelled field per entry and shows the error of a left required field', async () => {
    const modal = { close: vi.fn() };
    const data: DrFormData = { heading: 'New element', action: 'Create element', fields: KINDS['elements'].fields,
      values: {}, refs: {}, save: vi.fn() };
    TestBed.configureTestingModule({
      imports: [DrFormDialogComponent],
      providers: [{ provide: MatDialogRef, useValue: modal }, { provide: MAT_DIALOG_DATA, useValue: data }],
    });
    const f = TestBed.createComponent(DrFormDialogComponent);
    f.detectChanges();
    const root = f.nativeElement as HTMLElement;
    expect(root.querySelector('h2')!.textContent).toContain('New element');
    expect(root.querySelector('mat-label')!.textContent).toContain('Name');
    f.componentInstance.touch('name');
    for (let i = 0; i < 3; i++) {
      f.detectChanges();
      await f.whenStable();
    }
    expect(root.querySelector('mat-error')!.textContent).toContain('Enter name.');
  });
});
