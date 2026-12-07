import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';
import { ColumnFilterComponent } from './column-filter';

const VALUES = [
  { key: 'positive', label: 'Positive', count: 7 },
  { key: 'negative', label: 'Negative', count: 3 },
];

function setup(selected: string[] = []) {
  const load = vi.fn(async () => VALUES);
  const changes: string[][] = [];
  const f = TestBed.createComponent(ColumnFilterComponent);
  f.componentRef.setInput('title', 'Type');
  f.componentRef.setInput('selected', selected);
  f.componentRef.setInput('load', load);
  f.componentInstance.selectedChange.subscribe((v: string[]) => changes.push(v));
  f.detectChanges();
  return { f, load, changes, el: f.nativeElement as HTMLElement };
}

async function openMenu(f: ReturnType<typeof setup>['f'], el: HTMLElement) {
  (el.querySelector('button') as HTMLButtonElement).click();
  await f.whenStable();
  f.detectChanges();
  await f.whenStable();
  f.detectChanges();
}

describe('ColumnFilterComponent', () => {
  it('names the column and says when it is filtered', () => {
    const { el } = setup(['negative']);
    const b = el.querySelector('button')!;
    expect(b.textContent).toContain('Type');
    expect(b.textContent).toContain('(1)');
    expect(b.getAttribute('aria-label')).toBe('Type, 1 value selected');
  });

  it('lists the values with counts, all ticked, and narrows to the others when one is unticked', async () => {
    const { f, load, changes, el } = setup();
    await openMenu(f, el);
    expect(load).toHaveBeenCalledTimes(1);
    const overlay = document.body.querySelector('.cf')!;
    expect(overlay.textContent).toContain('Positive');
    expect(overlay.textContent).toContain('7');
    const boxes = [...overlay.querySelectorAll('input[type=checkbox]')] as HTMLInputElement[];
    expect(boxes.map(b => b.checked)).toEqual([true, true]);
    boxes[0].click();
    expect(changes).toEqual([['negative']]);
  });

  it('keeps one value ticked and goes back to "all" when everything is ticked again', async () => {
    const { f, changes, el } = setup(['negative']);
    await openMenu(f, el);
    const boxes = [...document.body.querySelectorAll('.cf input[type=checkbox]')] as HTMLInputElement[];
    boxes[1].click(); // untick the only selected value: refused
    expect(changes).toEqual([]);
    boxes[0].click(); // tick the other one: every value is ticked again
    expect(changes).toEqual([[]]);
  });
});
