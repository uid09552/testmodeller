import { ErrorStateMatcher } from '@angular/material/core';

/**
 * Shows a Material field's error when `test` is true, for fields bound to a plain draft rather than a
 * FormControl: `[errorStateMatcher]="nameInvalid"` with `nameInvalid = invalidWhen(() => attempted && !name)`.
 * Create it once as a field; a new object per change detection would change the input every pass.
 */
export function invalidWhen(test: () => boolean): ErrorStateMatcher {
  return { isErrorState: () => test() };
}
