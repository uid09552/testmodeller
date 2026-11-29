import { Component, CUSTOM_ELEMENTS_SCHEMA, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { IxModule } from '@siemens/ix-angular';
import { Column, EntityTableComponent } from './entity-table';

interface Row { id: string; name: string; n: number }

@Component({
  imports: [EntityTableComponent],
  template: `<tm-entity-table caption="Things" [rows]="rows()" [columns]="cols" [selectable]="true"
                              (open)="opened.push($event.id)" (checkedChange)="checked = $event" />`,
})
class HostComponent {
  rows = signal<Row[]>([
    { id: 'a', name: 'Banana', n: 2 }, { id: 'b', name: 'Apple', n: 10 }, { id: 'c', name: 'Cherry', n: 1 },
  ]);
  cols: Column<Row>[] = [
    { key: 'name', label: 'Name', text: r => r.name },
    { key: 'n', label: 'Count', text: r => `${r.n}`, sort: r => r.n },
  ];
  opened: string[] = [];
  checked: string[] = [];
}

// jsdom cannot run the real iX elements (no IntersectionObserver), so the table renders them inert.
beforeAll(() => {
  class NoIntersectionObserver {
    observe(): void { /* jsdom has no layout */ }
    unobserve(): void { /* nothing observed */ }
    disconnect(): void { /* nothing observed */ }
    takeRecords(): [] { return []; }
  }
  (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver ??= NoIntersectionObserver;
});

describe('EntityTableComponent', () => {
  let host: HostComponent;
  let root: HTMLElement;
  let detect: () => void;

  beforeEach(() => {
    TestBed.overrideComponent(EntityTableComponent, {
      remove: { imports: [IxModule] }, add: { schemas: [CUSTOM_ELEMENTS_SCHEMA] },
    });
    const f = TestBed.createComponent(HostComponent);
    f.detectChanges();
    host = f.componentInstance;
    root = f.nativeElement;
    detect = () => f.detectChanges();
  });

  const names = () => [...root.querySelectorAll('tbody tr')].map(r => r.querySelectorAll('td')[1]?.textContent?.trim());

  it('sorts by a column and flips the direction, with aria-sort', () => {
    const headers = root.querySelectorAll<HTMLElement>('th .et__sort');
    headers[1].click();
    detect();
    expect(names()).toEqual(['Cherry', 'Banana', 'Apple']);
    expect(headers[1].closest('th')!.getAttribute('aria-sort')).toBe('ascending');
    headers[1].click();
    detect();
    expect(names()).toEqual(['Apple', 'Banana', 'Cherry']);
  });

  it('filters by text', () => {
    const input = root.querySelector('ix-input[aria-label="Filter Things"]')!;
    input.dispatchEvent(new CustomEvent('valueChange', { detail: 'an' }));
    detect();
    expect(names()).toEqual(['Banana']);
    expect(root.textContent).toContain('1 of 3');
  });

  it('moves between rows with the arrows and opens one with Enter', () => {
    const rows = root.querySelectorAll<HTMLElement>('tbody tr');
    rows[0].focus();
    rows[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
    expect(document.activeElement).toBe(rows[1]);
    rows[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(host.opened).toEqual(['b']);
  });

  it('reports checked rows for bulk actions', () => {
    root.querySelector('thead ix-checkbox')!.dispatchEvent(new CustomEvent('checkedChange', { detail: true }));
    expect(host.checked).toEqual(['a', 'b', 'c']);
  });
});
