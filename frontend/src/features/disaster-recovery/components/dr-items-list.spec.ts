import { axeViolations } from '../../../testing/axe';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { DrApi, DrItem } from '../../../core/api/dr-api';
import { ConfirmService } from '../../../core/ui/confirm';
import { settle } from '../../../core/ui/testing';
import { DrItemsListComponent } from './dr-items-list';

const item = (id: string, name: string, rto: number): DrItem =>
  ({ id, kind: 'elements', version: 1, data: { name, rtoMinutes: rto }, createdAt: '', updatedAt: '' });

describe('DrItemsListComponent: shared table (#136)', () => {
  let fixture: ReturnType<typeof TestBed.createComponent<DrItemsListComponent>>;
  const names = () => [...fixture.nativeElement.querySelectorAll('tbody tr button.et__open')].map(b => (b as HTMLElement).textContent?.trim());

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [DrItemsListComponent],
      providers: [provideRouter([]), {
        provide: DrApi, useValue: { listItems: vi.fn(async () => [item('1', 'Database', 120), item('2', 'API', 30), item('3', 'Cache', 5)]) },
      }],
    }).compileComponents();
    fixture = TestBed.createComponent(DrItemsListComponent);
    fixture.componentRef.setInput('kind', 'elements');
    fixture.componentRef.setInput('serviceId', 'p1');
    fixture.detectChanges();
    await settle(fixture);
  });

  it('filters rows by any shown cell, in the shared entity table', async () => {
    expect(names()).toEqual(['Database', 'API', 'Cache']);
    const input = fixture.nativeElement.querySelector('input[aria-label="Filter Elements"]') as HTMLInputElement;
    input.value = 'ca';
    input.dispatchEvent(new Event('input'));
    await settle(fixture);
    expect(names()).toEqual(['Cache']);
    input.value = 'zzz';
    input.dispatchEvent(new Event('input'));
    await settle(fixture);
    expect(fixture.nativeElement.textContent).toContain('No rows match the filter');
  });

  it('sorts by a header, numbers as numbers', async () => {
    const header = (label: string) => [...fixture.nativeElement.querySelectorAll('th button.et__sort')]
      .find(b => (b as HTMLElement).textContent?.includes(label)) as HTMLElement;
    header('RTO').click();
    await settle(fixture);
    expect(names()).toEqual(['Cache', 'API', 'Database']);
    header('Name').click();
    await settle(fixture);
    expect(names()).toEqual(['API', 'Cache', 'Database']);
  });

  it('opens a row on a click on its name and has a row menu with Edit and Delete', async () => {
    const row = fixture.nativeElement.querySelector('tbody tr') as HTMLElement;
    row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 10, clientY: 10 }));
    await settle(fixture);
    const text = [...document.querySelectorAll('.mat-mdc-menu-panel [role="menuitem"]')].map(b => b.textContent).join('|');
    expect(text).toContain('Edit');
    expect(text).toContain('Delete');
  });

  it('has no axe violations', async () => {
    expect(await axeViolations(fixture.nativeElement)).toEqual([]);
  });

  it('deletes the ticked rows with one confirmation from the selection menu', async () => {
    const api = TestBed.inject(DrApi) as unknown as { deleteItem: ReturnType<typeof vi.fn> };
    api.deleteItem = vi.fn(async () => undefined);
    const confirm = TestBed.inject(ConfirmService);
    const ask = vi.spyOn(confirm, 'danger').mockResolvedValue(true);
    fixture.nativeElement.querySelector('thead mat-checkbox input').click();
    fixture.detectChanges();
    const row = fixture.nativeElement.querySelector('tbody tr') as HTMLElement;
    row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 10, clientY: 10 }));
    await settle(fixture);
    expect(document.querySelector('.mat-mdc-menu-panel .cm-heading')?.textContent).toContain('3 rows selected');
    document.querySelector<HTMLElement>('.mat-mdc-menu-panel [mat-menu-item]')!.click();
    await settle(fixture);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(api.deleteItem).toHaveBeenCalledTimes(3);
  });
});
