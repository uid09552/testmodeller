/** Spec helpers for Material overlays and controls that `setup.ts` does not cover. */

const text = (e: Element) => (e.textContent ?? '').replace(/\s+/g, ' ').trim();

/** The items of the open `mat-menu` panel (overlays live in `document.body`); `panelClass` narrows to one menu. */
export function menuItems(panelClass = 'mat-mdc-menu-panel'): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>(`.${panelClass} [role^="menuitem"]`)];
}

/** The text of every item of the open menu. */
export const menuTexts = (panelClass?: string): string[] => menuItems(panelClass).map(text);

/** The open menu's item whose text contains `contains`. Throws when there is none. */
export function menuItem(contains: string, panelClass?: string): HTMLElement {
  const item = menuItems(panelClass).find(i => text(i).includes(contains));
  if (!item) throw new Error(`no menu item "${contains}"`);
  return item;
}

/** Presses Escape on the element (a menu panel, a dialog) the way Material listens for it. */
export function pressEscape(el: Element): void {
  el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, bubbles: true } as KeyboardEventInit));
}

/** The native checkbox of the first `mat-checkbox` in `root` whose text contains `contains`. */
export function checkboxIn(root: ParentNode, contains: string): HTMLInputElement {
  const box = [...root.querySelectorAll('mat-checkbox')].find(c => text(c).includes(contains));
  const input = box?.querySelector<HTMLInputElement>('input');
  if (!input) throw new Error(`no checkbox "${contains}"`);
  return input;
}
