/**
 * Reads the values iX form components report. `ix-input`, `ix-textarea` and
 * `ix-select` emit `valueChange` with the value as `detail`, `ix-checkbox`
 * emits `checkedChange` with a boolean. The helpers return `any` on purpose:
 * the drafts hold enum-typed fields and a select can only report a string.
 */

/** Value of the "not set" item of a select: an item needs a non-empty value. */
export const NONE = '__none';

function detail(e: Event): unknown {
  const d = (e as CustomEvent<unknown>).detail;
  return Array.isArray(d) ? d[0] : d;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export const ixValue = {
  none: NONE,
  /** The reported text. */
  str: (e: Event): any => String(detail(e) ?? ''),
  /** The reported text, or null for blank or the "not set" item. */
  nul: (e: Event): any => {
    const v = String(detail(e) ?? '');
    return v === '' || v === NONE ? null : v;
  },
  /** The reported number, or null for blank or the "not set" item. */
  numNul: (e: Event): any => {
    const v = String(detail(e) ?? '');
    return v === '' || v === NONE ? null : Number(v);
  },
  /** The reported number. */
  num: (e: Event): any => Number(detail(e)),
  /** The reported checked state. */
  bool: (e: Event): boolean => detail(e) === true,
  /** A select value for a nullable field. */
  sel: (v: unknown): string => (v === null || v === undefined || v === '' ? NONE : String(v)),
};
/* eslint-enable @typescript-eslint/no-explicit-any */
