import { TestBed } from '@angular/core/testing';
import { MatDialogRef } from '@angular/material/dialog';
import { ToastService } from '../../../../core/ui/toast';
import { ThreatModelStore } from '../../state/threat-model.store';
import { DescribeDialogComponent } from './describe-dialog';

async function mount(found: unknown[] = [{ id: 'p1' }]) {
  const store = { requestProposals: vi.fn(async () => found) };
  const close = vi.fn();
  const toasts = { show: vi.fn() };
  TestBed.configureTestingModule({
    providers: [
      { provide: ThreatModelStore, useValue: store }, { provide: MatDialogRef, useValue: { close } },
      { provide: ToastService, useValue: toasts },
    ],
  });
  const fixture = TestBed.createComponent(DescribeDialogComponent);
  await fixture.whenStable();
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const button = () => [...root.querySelectorAll('button')].find(b => b.textContent?.includes('Propose architecture'))!;
  const type = async (t: string) => {
    const ta = root.querySelector('textarea')!;
    ta.value = t; ta.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  };
  return { fixture, store, close, toasts, button, type };
}

describe('DescribeDialogComponent', () => {
  it('asks only once the description is long enough, as an architecture proposal', async () => {
    const { fixture, store, close, button, type } = await mount();
    expect(button().disabled).toBe(true);
    await type('Too short');
    expect(button().disabled).toBe(true);
    await type('A web shop with a React front end, an API and a PostgreSQL database.');
    button().click();
    await fixture.whenStable();
    expect(store.requestProposals).toHaveBeenCalledWith('tm-architecture', 'A web shop with a React front end, an API and a PostgreSQL database.', []);
    expect(close).toHaveBeenCalledWith(true);
  });

  it('stays open and says so when nothing was proposed', async () => {
    const { fixture, close, toasts, button, type } = await mount([]);
    await type('A web shop with a React front end, an API and a PostgreSQL database.');
    button().click();
    await fixture.whenStable();
    expect(close).not.toHaveBeenCalled();
    expect(toasts.show).toHaveBeenCalledWith(expect.objectContaining({ type: 'info' }));
  });
});
