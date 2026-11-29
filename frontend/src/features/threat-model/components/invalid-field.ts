import { Directive, inject, input } from '@angular/core';
import { MatInput } from '@angular/material/input';
import { MatSelect } from '@angular/material/select';

/**
 * Shows the `mat-error` of a field in a signal-driven draft (no `FormControl`) while `tmInvalid` is true;
 * the caller computes it, typically "save was attempted and the value is empty".
 */
@Directive({ selector: '[tmInvalid]' })
export class InvalidFieldDirective {
  readonly tmInvalid = input(false);

  constructor() {
    const control = inject(MatInput, { self: true, optional: true }) ?? inject(MatSelect, { self: true });
    control.errorStateMatcher = { isErrorState: () => this.tmInvalid() };
  }
}
