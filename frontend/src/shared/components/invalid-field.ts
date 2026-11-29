import { Directive, DoCheck, inject, input } from '@angular/core';
import { MatInput } from '@angular/material/input';
import { MatSelect } from '@angular/material/select';

/**
 * Shows the `mat-error` of a field in a signal-driven draft (no `FormControl`) while `tmInvalid` is true;
 * the caller computes it, typically "save was attempted and the value is empty".
 */
@Directive({ selector: '[tmInvalid]' })
export class InvalidFieldDirective implements DoCheck {
  private readonly control: MatInput | MatSelect;

  readonly tmInvalid = input(false);

  constructor() {
    this.control = inject(MatInput, { self: true, optional: true }) ?? inject(MatSelect, { self: true });
    this.control.errorStateMatcher = { isErrorState: () => this.tmInvalid() };
  }

  /** Material only re-evaluates the error state itself when the control has an `ngControl`. */
  ngDoCheck(): void {
    this.control.updateErrorState();
  }
}
