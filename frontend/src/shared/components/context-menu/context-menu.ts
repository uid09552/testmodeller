import {
  ChangeDetectionStrategy, Component, ElementRef, input, signal, viewChild,
} from '@angular/core';
import { MatDividerModule } from '@angular/material/divider';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule, MatMenuTrigger } from '@angular/material/menu';

/** One entry of a context menu. An entry with `children` opens a submenu (for example "Status"). */
export interface MenuAction {
  label: string;
  icon?: string;
  run?: () => void | Promise<unknown>;
  disabled?: boolean;
  /** Destructive: drawn in the error colour (the label says what it does, so colour is not the only signal). */
  danger?: boolean;
  /** A choice in a submenu that is the current value: a check mark and `aria-checked`. */
  checked?: boolean;
  /** A divider before this entry. */
  divider?: boolean;
  /** A keyboard hint shown at the end, for example `Enter`. */
  hint?: string;
  children?: MenuAction[];
}

/**
 * A right-click menu (issue: quick edits). Place one per view, call `open(event, actions)` from a `(contextmenu)`
 * handler. The menu is a Material menu anchored at the pointer, or below the focused element when it was opened with
 * the keyboard (the Menu key or Shift+F10 fire `contextmenu` too). Focus goes back to the element it came from before
 * the chosen action runs, so a dialog the action opens returns focus there as well.
 */
@Component({
  selector: 'tm-context-menu',
  imports: [MatMenuModule, MatIconModule, MatDividerModule],
  template: `
    <div #anchor class="cm-anchor" aria-hidden="true" [matMenuTriggerFor]="menu"
         [style.left.px]="pos().x" [style.top.px]="pos().y" (menuClosed)="closed()"></div>
    <mat-menu #menu="matMenu" [attr.aria-label]="label()">
      <ng-template matMenuContent>
        @for (a of actions(); track $index) {
          @if (a.divider) { <mat-divider /> }
          @if (a.children?.length) {
            <button mat-menu-item type="button" [matMenuTriggerFor]="sub" [disabled]="a.disabled">
              @if (a.icon) { <mat-icon aria-hidden="true">{{ a.icon }}</mat-icon> }
              <span>{{ a.label }}</span>
            </button>
            <mat-menu #sub="matMenu">
              @for (c of a.children; track $index) {
                @if (c.divider) { <mat-divider /> }
                <button mat-menu-item type="button" [role]="c.checked !== undefined ? 'menuitemradio' : 'menuitem'"
                        [attr.aria-checked]="c.checked ?? null" [disabled]="c.disabled" [class.cm-danger]="c.danger"
                        (click)="choose(c)">
                  <mat-icon aria-hidden="true">{{ c.checked ? 'check' : (c.icon ?? '') }}</mat-icon>
                  <span>{{ c.label }}</span>
                </button>
              }
            </mat-menu>
          } @else {
            <button mat-menu-item type="button" [disabled]="a.disabled" [class.cm-danger]="a.danger" (click)="choose(a)">
              @if (a.icon) { <mat-icon aria-hidden="true">{{ a.icon }}</mat-icon> }
              <span class="cm-label">{{ a.label }}</span>
              @if (a.hint) { <span class="cm-hint tm-body-sm">{{ a.hint }}</span> }
            </button>
          }
        }
      </ng-template>
    </mat-menu>
  `,
  styles: `
    .cm-anchor { position: fixed; width: 0; height: 0; pointer-events: none; }
    .cm-danger, .cm-danger mat-icon { color: var(--mat-sys-error); }
    .cm-hint { margin-inline-start: var(--tm-space-60); color: var(--mat-sys-on-surface-variant); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ContextMenuComponent {
  /** What the menu is about, for screen readers ("Threat THR-4"). */
  readonly label = input('Actions');
  readonly actions = signal<MenuAction[]>([]);
  readonly pos = signal({ x: 0, y: 0 });
  private readonly trigger = viewChild.required(MatMenuTrigger);
  private readonly anchor = viewChild.required<ElementRef<HTMLElement>>('anchor');
  private returnTo: HTMLElement | null = null;
  private pending: MenuAction | null = null;

  /** Opens the menu with these actions at the pointer (or under the element, from the keyboard). */
  open(event: MouseEvent | KeyboardEvent, actions: MenuAction[]): void {
    event.preventDefault();
    event.stopPropagation();
    const t = this.trigger();
    if (t.menuOpen) t.closeMenu();
    // A handler's own element; for an event passed on later (AG Grid) the focusable cell under the pointer.
    const current = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
    const target = event.target instanceof Element ? event.target.closest<HTMLElement>('[tabindex]') : null;
    this.returnTo = current ?? target;
    const mouse = event instanceof MouseEvent && (event.clientX !== 0 || event.clientY !== 0);
    let x: number, y: number;
    if (mouse) {
      x = (event as MouseEvent).clientX;
      y = (event as MouseEvent).clientY;
    } else {
      const r = this.returnTo?.getBoundingClientRect();
      x = r ? r.left + Math.min(r.width / 2, 48) : 0;
      y = r ? r.bottom : 0;
    }
    this.actions.set(actions);
    this.pos.set({ x, y });
    // The anchor has to be in place before the overlay measures it.
    const a = this.anchor().nativeElement;
    a.style.left = `${x}px`;
    a.style.top = `${y}px`;
    t.openMenu();
  }

  choose(a: MenuAction): void {
    this.pending = a;
  }

  /** Runs the chosen action once the menu is gone and focus is back where it was. */
  closed(): void {
    const a = this.pending;
    this.pending = null;
    if (this.returnTo?.isConnected) this.returnTo.focus();
    if (a?.run && !a.disabled) void a.run();
  }
}
