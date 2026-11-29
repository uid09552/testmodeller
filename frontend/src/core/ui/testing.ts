import { ComponentFixture } from '@angular/core/testing';

/**
 * Helpers for specs that mount real Angular Material components (jsdom renders them).
 * `root` is the fixture's native element; overlays (select panels, menus, dialogs) live in `document.body`.
 */

const text = (e: Element) => (e.textContent ?? '').replace(/\s+/g, ' ').trim();

/** Lets change detection, microtasks and a macrotask run. */
export async function settle(fixture: ComponentFixture<unknown>, rounds = 3): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    await new Promise(r => setTimeout(r));
    await fixture.whenStable();
    fixture.detectChanges();
  }
}

/** The first element matching `selector` whose text contains `contains`. Throws when there is none. */
export function byText<E extends HTMLElement = HTMLElement>(root: ParentNode, selector: string, contains: string): E {
  const el = [...root.querySelectorAll<E>(selector)].find(e => text(e).includes(contains));
  if (!el) throw new Error(`no ${selector} with text "${contains}"`);
  return el;
}

/** The `mat-form-field` whose `mat-label` reads `label` (exact, or contains when `partial`). */
export function fieldByLabel(root: ParentNode, label: string, partial = false): HTMLElement {
  const f = [...root.querySelectorAll<HTMLElement>('mat-form-field')].find(e => {
    const l = e.querySelector('mat-label');
    return l ? (partial ? text(l).includes(label) : text(l) === label) : false;
  });
  if (!f) throw new Error(`no field labelled "${label}"`);
  return f;
}

/** The native `input`/`textarea` of the field with this label. */
export function inputByLabel(root: ParentNode, label: string, partial = false): HTMLInputElement | HTMLTextAreaElement {
  const i = fieldByLabel(root, label, partial).querySelector<HTMLInputElement | HTMLTextAreaElement>('input, textarea');
  if (!i) throw new Error(`field "${label}" has no input`);
  return i;
}

/** Types into the field with this label (sets the value and fires `input`). */
export function typeInto(root: ParentNode, label: string, value: string, partial = false): void {
  const i = inputByLabel(root, label, partial);
  i.value = value;
  i.dispatchEvent(new Event('input', { bubbles: true }));
}

/** Opens the `mat-select` with this label and picks the option whose text matches `option` (exactly). */
export async function pickOption(fixture: ComponentFixture<unknown>, label: string, option: string): Promise<void> {
  const root = fixture.nativeElement as HTMLElement;
  const trigger = fieldByLabel(root, label, true).querySelector<HTMLElement>('.mat-mdc-select-trigger');
  if (!trigger) throw new Error(`field "${label}" is not a select`);
  trigger.click();
  fixture.detectChanges();
  await settle(fixture, 1);
  const opt = [...document.querySelectorAll<HTMLElement>('mat-option')].find(o => text(o) === option);
  if (!opt) throw new Error(`no option "${option}" in "${label}"`);
  opt.click();
  fixture.detectChanges();
  await settle(fixture, 1);
}

/** The option texts of the select with this label (opens and closes the panel). */
export async function optionsOf(fixture: ComponentFixture<unknown>, label: string): Promise<string[]> {
  const root = fixture.nativeElement as HTMLElement;
  const trigger = fieldByLabel(root, label, true).querySelector<HTMLElement>('.mat-mdc-select-trigger');
  if (!trigger) throw new Error(`field "${label}" is not a select`);
  trigger.click();
  fixture.detectChanges();
  await settle(fixture, 1);
  const texts = [...document.querySelectorAll('mat-option')].map(text);
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  fixture.detectChanges();
  return texts;
}

/** The dialog currently open (`mat-dialog-container`), or null. */
export const openDialog = (): HTMLElement | null => document.querySelector('mat-dialog-container');

/** The snack bar text currently shown, or ''. */
export const snackText = (): string => text(document.querySelector('mat-snack-bar-container') ?? document.createElement('i'));
