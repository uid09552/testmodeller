import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { fieldByLabel, openDialog, settle } from '../../../../core/ui/testing';
import { EDITOR_PROJECT_ID, ProjectThreats } from '../../../threat-model/state/project-threats';
import { StateTest } from '../../state/model-editor.store';
import { TestCaseDialogComponent, TestDraft } from './test-case-dialog';

const TEST: StateTest = {
  id: 't1', seq: 1, name: 'Lockout', category: 'feature', polarity: 'negative',
  given: '', when: 'fail three times', then: 'locked', threatIds: ['th1'],
};

describe('TestCaseDialogComponent threats (ADR 0016)', () => {
  async function render(project: string | null, options = [{ id: 'th1', label: 'THR-1 Takeover' }, { id: 'th2', label: 'THR-2 Brute force' }]) {
    const threats = { options: vi.fn(async () => options) };
    TestBed.configureTestingModule({
      imports: [TestCaseDialogComponent],
      providers: [
        { provide: ProjectThreats, useValue: threats },
        { provide: EDITOR_PROJECT_ID, useValue: signal(project) },
      ],
    });
    const f = TestBed.createComponent(TestCaseDialogComponent);
    f.componentRef.setInput('test', TEST);
    f.detectChanges();
    await settle(f);
    return { f, threats };
  }

  it("offers the editor project's threats and saves the chosen ones", async () => {
    const { f, threats } = await render('p1');
    expect(threats.options).toHaveBeenCalledWith('p1');
    expect(fieldByLabel(openDialog()!, 'Threats').querySelector('mat-select')).not.toBeNull();
    expect(f.componentInstance.threatIds()).toEqual(['th1']);

    let saved: TestDraft | undefined;
    f.componentInstance.save.subscribe(d => (saved = d));
    f.componentInstance.setThreats({ value: ['th1', 'th2'] });
    f.componentInstance.onSave();
    expect(saved?.threatIds).toEqual(['th1', 'th2']);
  });

  it('hides the field without a project or without threats', async () => {
    const none = await render(null);
    expect(none.threats.options).not.toHaveBeenCalled();
    expect(openDialog()!.querySelector('mat-select')).toBeNull();
    none.f.destroy();
    TestBed.resetTestingModule();
    const empty = await render('p1', []);
    expect(openDialog()!.querySelector('mat-select')).toBeNull();
    empty.f.destroy();
  });

  it('edits the data table as text and blocks saving a broken one', async () => {
    const { f } = await render(null);
    const c = f.componentInstance;
    let saved: TestDraft | undefined;
    c.save.subscribe(d => (saved = d));

    c.setDataText('| user | pw |\n| ann | a1 |\n| bo | b2 |');
    expect(c.dataHint()).toBe('2 rows, 2 columns');
    c.onSave();
    expect(saved?.dataTable).toEqual({ columns: ['user', 'pw'], rows: [['ann', 'a1'], ['bo', 'b2']] });

    saved = undefined as TestDraft | undefined;
    c.setDataText('| user | pw |\n| ann |');
    expect(c.dataError()).toContain('Row 1');
    expect(c.valid()).toBe(false);
    c.onSave();
    expect(saved).toBeUndefined();

    c.setDataText('');
    expect(c.valid()).toBe(true);
    c.onSave();
    expect((saved as TestDraft | undefined)?.dataTable).toBeUndefined();
  });
});
