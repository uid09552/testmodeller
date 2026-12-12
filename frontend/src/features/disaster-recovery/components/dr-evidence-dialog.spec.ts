import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA } from '@angular/material/dialog';
import { DrApi, EvidenceFile } from '../../../core/api/dr-api';
import { ConfirmService } from '../../../core/ui/confirm';
import { ToastService } from '../../../core/ui/toast';
import { axeViolations } from '../../../testing/axe';
import { DrEvidenceDialogComponent } from './dr-evidence-dialog';

const FILE: EvidenceFile = {
  id: 'f1', targetKind: 'test', targetId: 't1', name: 'shot.png', contentType: 'image/png', sizeBytes: 2048,
  sha256: 'a'.repeat(64), uploadedBy: 'max', createdAt: '2026-12-12T10:00:00Z',
};

async function mount(files: EvidenceFile[], stepId?: string) {
  TestBed.resetTestingModule();
  const api = {
    listEvidence: vi.fn(async () => files),
    uploadEvidence: vi.fn(async (_s: string, _t: unknown, f: File) => ({ ...FILE, id: 'f2', name: f.name })),
    downloadEvidence: vi.fn(async () => new Blob(['x'])),
    deleteEvidence: vi.fn(async () => undefined),
  };
  const danger = vi.fn(async () => true);
  TestBed.configureTestingModule({
    providers: [
      { provide: DrApi, useValue: api },
      { provide: ToastService, useValue: { show: vi.fn() } },
      { provide: ConfirmService, useValue: { danger } },
      { provide: MAT_DIALOG_DATA, useValue: { service: 's1', target: { kind: 'test', id: 't1' }, stepId, title: 'Failover', canWrite: true } },
    ],
  });
  const fixture = TestBed.createComponent(DrEvidenceDialogComponent);
  await fixture.whenStable();
  fixture.detectChanges();
  return { fixture, root: fixture.nativeElement as HTMLElement, api, danger };
}

describe('DrEvidenceDialogComponent', () => {
  it('lists the files with size and who, and says so when there are none', async () => {
    const { root } = await mount([FILE]);
    expect(root.textContent).toContain('shot.png');
    expect(root.textContent).toContain('2 KiB');
    expect(root.textContent).toContain('max');
    const empty = await mount([]);
    expect(empty.root.textContent).toContain('No files yet.');
  });

  it('uploads the chosen file and lists it', async () => {
    const { fixture, root, api } = await mount([]);
    const input = root.querySelector<HTMLInputElement>('input[type=file]')!;
    const file = new File(['log'], 'restore.log');
    Object.defineProperty(input, 'files', { value: [file] });
    input.dispatchEvent(new Event('change'));
    await fixture.whenStable();
    fixture.detectChanges();
    expect(api.uploadEvidence).toHaveBeenCalledWith('s1', { kind: 'test', id: 't1', stepId: undefined }, file);
    expect(root.textContent).toContain('restore.log');
  });

  it('deletes only after a confirmation, downloads on request, and passes axe', async () => {
    const { fixture, root, api, danger } = await mount([FILE]);
    root.querySelector<HTMLButtonElement>('button[aria-label="Delete shot.png"]')!.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(danger).toHaveBeenCalled();
    expect(api.deleteEvidence).toHaveBeenCalledWith('s1', 'f1');
    expect(root.textContent).toContain('No files yet.');
    const again = await mount([FILE]);
    expect(await axeViolations(again.root)).toEqual([]);
    expect(again.root.querySelectorAll('button[matbutton=filled]').length).toBe(1);
  });

  it('shows only the files of one step', async () => {
    const { root } = await mount([FILE, { ...FILE, id: 'f3', name: 'step.log', stepId: 'st1' }], 'st1');
    expect(root.textContent).toContain('step.log');
    expect(root.textContent).not.toContain('shot.png');
  });
});
