import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { settle, typeInto } from '../../../../core/ui/testing';
import { MenuAction } from '../../../../shared/components/context-menu/context-menu';
import { Column, EntityTableComponent } from './entity-table';

interface Row { id: string; name: string; n: number }

@Component({
  imports: [EntityTableComponent],
  template: `<tm-entity-table caption="Things" [rows]="rows()" [columns]="cols" [selectable]="true"
                              (open)="opened.push($event.id)" (checkedChange)="checked = $event" [actions]="actions" />`,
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
  removed: string[] = [];
  actions = (r: Row): MenuAction[] => [{ label: 'Delete', danger: true, run: () => { this.removed.push(r.id); } }];
}

describe('EntityTableComponent', () => {
  let host: HostComponent;
  let root: HTMLElement;
  let detect: () => void;

  beforeEach(() => {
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
    typeInto(root, 'Filter', 'an');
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
    root.querySelector<HTMLInputElement>('thead mat-checkbox input')!.click();
    expect(host.checked).toEqual(['a', 'b', 'c']);
  });

  it('opens a context menu on right click with Edit and the view\'s quick edits', async () => {
    const f = TestBed.createComponent(HostComponent);
    f.detectChanges();
    const row = f.nativeElement.querySelector('tbody tr') as HTMLElement;
    row.dispatchEvent(new MouseEvent('contextmenu', { clientX: 5, clientY: 5, bubbles: true, cancelable: true }));
    await settle(f);
    const items = [...document.querySelectorAll<HTMLElement>('.mat-mdc-menu-panel [mat-menu-item]')];
    expect(items.map(b => b.querySelector('.cm-label')?.textContent?.trim())).toEqual(['Edit', 'Delete']);
    items[1].click();
    await settle(f);
    expect(f.componentInstance.removed).toEqual(['a']);
    row.dispatchEvent(new MouseEvent('contextmenu', { clientX: 5, clientY: 5, bubbles: true, cancelable: true }));
    await settle(f);
    document.querySelector<HTMLElement>('.mat-mdc-menu-panel [mat-menu-item]')!.click();
    await settle(f);
    expect(f.componentInstance.opened).toEqual(['a']);
  });
});
