import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { DrApi, DrItem } from '../../../core/api/dr-api';
import { settle } from '../../../core/ui/testing';
import { DrItemsListComponent } from './dr-items-list';

const item = (id: string, name: string, rto: number): DrItem =>
  ({ id, kind: 'elements', version: 1, data: { name, rtoMinutes: rto }, createdAt: '', updatedAt: '' });

describe('DrItemsListComponent: filter and sort (#136)', () => {
  let fixture: ReturnType<typeof TestBed.createComponent<DrItemsListComponent>>;
  const names = () => [...fixture.nativeElement.querySelectorAll('tr.dr__row')].map(r => (r as HTMLElement).getAttribute('aria-label'));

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

  it('filters rows by any shown cell', async () => {
    expect(names()).toEqual(['Database', 'API', 'Cache']);
    fixture.componentInstance.query.set('ca');
    await settle(fixture);
    expect(names()).toEqual(['Cache']);
    fixture.componentInstance.query.set('zzz');
    await settle(fixture);
    expect(fixture.nativeElement.textContent).toContain('No elements match');
  });

  it('sorts by a header, numbers as numbers', async () => {
    fixture.componentInstance.sort.set({ active: 'rtoMinutes', direction: 'asc' });
    await settle(fixture);
    expect(names()).toEqual(['Cache', 'API', 'Database']);
    fixture.componentInstance.sort.set({ active: 'name', direction: 'desc' });
    await settle(fixture);
    expect(names()).toEqual(['Database', 'Cache', 'API']);
  });

  it('has sortable column headers', () => {
    expect(fixture.nativeElement.querySelectorAll('th.mat-sort-header').length).toBeGreaterThan(1);
  });
});
