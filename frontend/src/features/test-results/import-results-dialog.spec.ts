import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { settle as settleFixture } from '../../core/ui/testing';
import { ApiError } from '../../core/api/api-error';
import { ImportReport, TestResultsApi } from '../../core/api/test-results-api';
import { ImportResultsDialogComponent } from './import-results-dialog';

const REPORT: ImportReport = {
  dryRun: true, total: 45, matched: 40, recorded: 0, duplicates: 0,
  unmatched: ['a', 'b', 'c', 'd'], ambiguous: ['Twice'],
};

describe('ImportResultsDialogComponent', () => {
  let calls: { project: string; format: string; dryRun: boolean; name: string }[];
  let answer: () => Promise<ImportReport>;
  let imported: ImportReport[];
  let data: unknown;
  let ref: { close: ReturnType<typeof vi.fn> };
  let fixture: ReturnType<typeof TestBed.createComponent<ImportResultsDialogComponent>>;
  let root: HTMLElement;

  beforeEach(async () => {
    calls = [];
    imported = [];
    answer = async () => REPORT;
    data = {
      projects: [{ id: 'p1', name: 'Shop' }, { id: 'p2', name: 'Bank' }],
      projectId: 'p2',
      imported: (r: ImportReport) => imported.push(r),
    };
    ref = { close: vi.fn() };
    await TestBed.configureTestingModule({
      imports: [ImportResultsDialogComponent],
      providers: [
        { provide: MatDialogRef, useValue: ref },
        { provide: MAT_DIALOG_DATA, useValue: data },
        {
          provide: TestResultsApi,
          useValue: {
            import: (project: string, format: string, file: File, dryRun: boolean) => {
              calls.push({ project, format, dryRun, name: file.name });
              return answer();
            },
          },
        },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(ImportResultsDialogComponent);
    fixture.detectChanges();
    root = fixture.nativeElement;
  });

  const button = (label: string) =>
    [...root.querySelectorAll<HTMLButtonElement>('mat-dialog-actions button')].find(b => b.textContent?.trim() === label)!;
  const pick = (name: string, size = 10) => {
    fixture.componentInstance.pickFile(new File(['x'.repeat(size)], name));
    fixture.detectChanges();
  };
  const settle = () => settleFixture(fixture);

  it('cannot send before a file is chosen', () => {
    expect(fixture.componentInstance.canSend()).toBe(false);
    expect((button('Import') as HTMLButtonElement).disabled).toBe(true);
  });

  it('guesses the format from the file name and takes the file from the file input', () => {
    pick('cucumber-report.json');
    expect(fixture.componentInstance.format()).toBe('cucumber');
    const input = root.querySelector<HTMLInputElement>('input[type="file"]')!;
    Object.defineProperty(input, 'files', { value: [new File(['x'], 'TEST-login.xml')], configurable: true });
    input.dispatchEvent(new Event('change'));
    expect(fixture.componentInstance.format()).toBe('junit');
    expect(fixture.componentInstance.file()!.name).toBe('TEST-login.xml');
  });

  it('previews with a dry run into the preselected project and shows the report', async () => {
    pick('results.xml');
    await fixture.componentInstance.preview();
    await settle();

    expect(calls).toEqual([{ project: 'p2', format: 'junit', dryRun: true, name: 'results.xml' }]);
    const text = root.querySelector('.import__report')!.textContent!.replace(/\s+/g, ' ');
    expect(text).toContain('Preview: 45 results in the file, 40 matched, 40 would be recorded');
    expect(text).toContain('Unmatched (4)');
    expect(text).toContain('Twice');
  });

  it('changes the project and format from the selects, ignoring unknown values', () => {
    const c = fixture.componentInstance;
    c.setProject({ value: 'p1' });
    expect(c.project()).toBe('p1');
    c.setProject({ value: 'nope' });
    expect(c.project()).toBe('p1');
    c.setFormat({ value: 'cucumber' });
    expect(c.format()).toBe('cucumber');
    c.setFormat({ value: 'csv' });
    expect(c.format()).toBe('cucumber');
  });

  it('imports and tells the caller when something was recorded, staying open to show the report', async () => {
    answer = async () => ({ ...REPORT, dryRun: false, recorded: 40 });
    pick('results.xml');
    await fixture.componentInstance.run();
    await settle();

    expect(calls[0].dryRun).toBe(false);
    expect(imported).toHaveLength(1);
    expect(root.querySelector('.import__report')!.textContent).toContain('40 recorded');
    expect(ref.close).not.toHaveBeenCalled();
  });

  it('shows the server explanation when the file is rejected', async () => {
    answer = async () => { throw new ApiError('cannot import this file: XML with a DOCTYPE is not accepted', 400); };
    pick('evil.xml');
    await fixture.componentInstance.run();
    await settle();

    expect(root.querySelector('tm-message-bar')!.textContent).toContain('DOCTYPE');
    expect(root.querySelector('.import__report')).toBeNull();
  });

  it('refuses a file over 10 MB before sending it, and closes on request', () => {
    pick('huge.xml', 10 * 1024 * 1024 + 1);
    expect(root.querySelector('tm-message-bar')!.textContent).toContain('10 MB');
    expect(fixture.componentInstance.canSend()).toBe(false);
    fixture.componentInstance.close();
    expect(ref.close).toHaveBeenCalled();
  });
});
