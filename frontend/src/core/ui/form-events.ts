/**
 * Reads what Material form controls report, whatever the control: a DOM `input`/`change` event
 * (`<input matInput>`, `<textarea matInput>`), `MatSelectChange`/`MatRadioChange`/`MatButtonToggleChange` (`value`),
 * or `MatCheckboxChange`/`MatSlideToggleChange` (`checked`). The helpers return `any` on purpose: the drafts hold
 * enum-typed fields and a control can only report a string.
 *
 *   <input matInput [value]="d().name" (input)="patch({ name: fv.str($event) })">
 *   <mat-select [value]="fv.sel(d().kind)" (selectionChange)="patch({ kind: fv.nul($event) })">
 *   <mat-checkbox [checked]="d().on" (change)="patch({ on: fv.bool($event) })">
 */

/** Value of the "not set" option of a select (an option can carry `null`, but a string keeps selects uniform). */
export const NONE = '__none';

function raw(e: unknown): unknown {
  if (e instanceof Event) {
    const t = e.target as HTMLInputElement | null;
    return t?.type === 'checkbox' ? t.checked : t?.value;
  }
  if (e && typeof e === 'object') {
    if ('checked' in e) return (e as { checked: unknown }).checked;
    if ('value' in e) return (e as { value: unknown }).value;
  }
  return e;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export const fv = {
  none: NONE,
  /** The reported text. */
  str: (e: unknown): any => String(raw(e) ?? ''),
  /** The reported text, or null for blank or the "not set" option. */
  nul: (e: unknown): any => {
    const v = String(raw(e) ?? '');
    return v === '' || v === NONE ? null : v;
  },
  /** The reported number, or null for blank or the "not set" option. */
  numNul: (e: unknown): any => {
    const v = String(raw(e) ?? '');
    return v === '' || v === NONE ? null : Number(v);
  },
  /** The reported number. */
  num: (e: unknown): any => Number(raw(e)),
  /** The reported checked state. */
  bool: (e: unknown): boolean => raw(e) === true,
  /** A select value for a nullable field. */
  sel: (v: unknown): string => (v === null || v === undefined || v === '' ? NONE : String(v)),
};
/* eslint-enable @typescript-eslint/no-explicit-any */
