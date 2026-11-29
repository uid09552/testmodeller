import { CUSTOM_ELEMENTS_SCHEMA } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { IxActiveModal, IxModule } from '@siemens/ix-angular';
import { ApiError } from '../../core/api/api-error';
import { ImportReport, TestResultsApi } from '../../core/api/test-results-api';
import { ImportResultsDialogComponent } from './import-results-dialog';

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

const REPORT: ImportReport = {
  dryRun: true, total: 45, matched: 40, recorded: 0, duplicates: 0,
  unmatched: ['a', 'b', 'c', 'd'], ambiguous: ['Twice'],
};

describe('ImportResultsDialogComponent', () => {
  let calls: { project: string; format: string; dryRun: boolean; name: string }[];
  let answer: () => Promise<ImportReport>;
  let imported: ImportReport[];
  let modal: { data: unknown; dismiss: ReturnType<typeof vi.fn>; close: ReturnType<typeof vi.fn> };
  let fixture: ReturnType<typeof TestBed.createComponent<ImportResultsDialogComponent>>;
  let root: HTMLElement;

  beforeEach(async () => {
    calls = [];
    imported = [];
    answer = async () => REPORT;
    modal = {
      data: {
        projects: [{ id: 'p1', name: 'Shop' }, { id: 'p2', name: 'Bank' }],
        projectId: 'p2',
        imported: (r: ImportReport) => imported.push(r),
      },
      dismiss: vi.fn(),
      close: vi.fn(),
    };
    await TestBed.configureTestingModule({
      imports: [ImportResultsDialogComponent],
      providers: [
        { provide: IxActiveModal, useValue: modal },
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
    TestBed.overrideComponent(ImportResultsDialogComponent, {
      remove: { imports: [IxModule] },
      add: { schemas: [CUSTOM_ELEMENTS_SCHEMA] },
    });
    fixture = TestBed.createComponent(ImportResultsDialogComponent);
    fixture.detectChanges();
    root = fixture.nativeElement;
  });

  const button = (label: string) =>
    [...root.querySelectorAll<HTMLElement>('ix-modal-footer ix-button')].find(b => b.textContent?.trim() === label)!;
  const pick = (name: string, size = 10) => {
    fixture.componentInstance.pickFile(new File(['x'.repeat(size)], name));
    fixture.detectChanges();
  };
  const settle = async () => { await fixture.whenStable(); fixture.detectChanges(); };

  it('cannot send before a file is chosen', () => {
    expect(fixture.componentInstance.canSend()).toBe(false);
    expect((button('Import') as unknown as { disabled: boolean }).disabled).toBe(true);
  });

  it('guesses the format from the file name and takes the file from ix-upload', () => {
    pick('cucumber-report.json');
    expect(fixture.componentInstance.format()).toBe('cucumber');
    fixture.componentInstance.pickFiles(new CustomEvent('filesChanged', { detail: [new File(['x'], 'TEST-login.xml')] }));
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
    c.setProject(new CustomEvent('valueChange', { detail: 'p1' }));
    expect(c.project()).toBe('p1');
    c.setProject(new CustomEvent('valueChange', { detail: 'nope' }));
    expect(c.project()).toBe('p1');
    c.setFormat(new CustomEvent('valueChange', { detail: 'cucumber' }));
    expect(c.format()).toBe('cucumber');
    c.setFormat(new CustomEvent('valueChange', { detail: 'csv' }));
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
    expect(modal.dismiss).not.toHaveBeenCalled();
  });

  it('shows the server explanation when the file is rejected', async () => {
    answer = async () => { throw new ApiError('cannot import this file: XML with a DOCTYPE is not accepted', 400); };
    pick('evil.xml');
    await fixture.componentInstance.run();
    await settle();

    expect(root.querySelector('ix-message-bar')!.textContent).toContain('DOCTYPE');
    expect(root.querySelector('.import__report')).toBeNull();
  });

  it('refuses a file over 10 MB before sending it, and closes on request', () => {
    pick('huge.xml', 10 * 1024 * 1024 + 1);
    expect(root.querySelector('ix-message-bar')!.textContent).toContain('10 MB');
    expect(fixture.componentInstance.canSend()).toBe(false);
    fixture.componentInstance.close();
    expect(modal.dismiss).toHaveBeenCalledWith(null);
  });
});
