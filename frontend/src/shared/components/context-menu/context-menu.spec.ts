import { Component, viewChild } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { settle } from '../../../core/ui/testing';
import { ContextMenuComponent, MenuAction } from './context-menu';

@Component({
  imports: [ContextMenuComponent],
  template: `<button id="row" type="button">Row</button><tm-context-menu label="Row actions" />`,
})
class HostComponent {
  readonly menu = viewChild.required(ContextMenuComponent);
}

const items = () => [...document.querySelectorAll<HTMLElement>('.mat-mdc-menu-panel [mat-menu-item]')];
const item = (text: string) => items().find(b => b.textContent?.includes(text))!;

describe('ContextMenuComponent', () => {
  it('opens at the pointer and runs the chosen action once it is closed, with focus back on the row', async () => {
    const f = TestBed.createComponent(HostComponent);
    f.detectChanges();
    const row = f.nativeElement.querySelector('#row') as HTMLElement;
    const ran: string[] = [];
    const actions: MenuAction[] = [
      { label: 'Edit', icon: 'edit', run: () => { ran.push(`edit, focus on ${document.activeElement?.id}`); } },
      { label: 'Off', disabled: true, run: () => { ran.push('off'); } },
      { label: 'Delete', danger: true, divider: true, run: () => { ran.push('delete'); } },
    ];
    const ev = new MouseEvent('contextmenu', { clientX: 40, clientY: 60, cancelable: true, bubbles: true });
    row.addEventListener('contextmenu', e => f.componentInstance.menu().open(e, actions));
    row.dispatchEvent(ev);
    await settle(f);
    expect(ev.defaultPrevented).toBe(true);
    expect(items().map(b => b.querySelector('.cm-label')?.textContent?.trim())).toEqual(['Edit', 'Off', 'Delete']);
    expect(item('Off').getAttribute('aria-disabled')).toBe('true');
    expect(item('Delete').classList).toContain('cm-danger');
    expect(f.componentInstance.menu().pos()).toEqual({ x: 40, y: 60 });

    item('Edit').click();
    await settle(f);
    expect(ran).toEqual(['edit, focus on row']);
  });

  it('marks the current choice of a submenu and opens under the element from the keyboard', async () => {
    const f = TestBed.createComponent(HostComponent);
    f.detectChanges();
    const row = f.nativeElement.querySelector('#row') as HTMLElement;
    row.getBoundingClientRect = () => ({ left: 10, top: 20, width: 200, height: 30, right: 210, bottom: 50, x: 10, y: 20, toJSON: () => ({}) });
    let chosen = '';
    row.addEventListener('contextmenu', e => f.componentInstance.menu().open(e, [{
      label: 'Status', icon: 'flag', children: [
        { label: 'Planned', checked: true },
        { label: 'Verified', checked: false, run: () => { chosen = 'verified'; } },
      ],
    }]));
    // The Menu key fires contextmenu without pointer coordinates.
    row.dispatchEvent(new MouseEvent('contextmenu', { cancelable: true, bubbles: true }));
    await settle(f);
    expect(f.componentInstance.menu().pos()).toEqual({ x: 58, y: 50 });
    item('Status').click();
    await settle(f);
    const planned = item('Planned');
    expect(planned.getAttribute('role')).toBe('menuitemradio');
    expect(planned.getAttribute('aria-checked')).toBe('true');
    expect(item('Verified').getAttribute('aria-checked')).toBe('false');
    item('Verified').click();
    await settle(f);
    expect(chosen).toBe('verified');
  });
});
