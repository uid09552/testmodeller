import { ChangeDetectionStrategy, Component, input, model } from '@angular/core';
import { MatCheckboxModule } from '@angular/material/checkbox';

export interface PickOption { id: string; label: string }

/** A labelled list of checkboxes choosing ids, e.g. the assets of a component. */
@Component({
  selector: 'tm-multi-pick',
  imports: [MatCheckboxModule],
  template: `
    <fieldset class="mp">
      <legend class="tm-body-sbold">{{ legend() }}</legend>
      @for (o of options(); track o.id) {
        <mat-checkbox class="mp__row" [checked]="value().includes(o.id)" (change)="toggle(o.id)">{{ o.label }}</mat-checkbox>
      } @empty {
        <p class="mp__empty tm-body-sm">{{ emptyText() }}</p>
      }
    </fieldset>
  `,
  styles: `
    .mp {
      border: 0;
      padding: 0;
      margin: 0;
      min-width: 0;
      max-height: var(--tm-size-150);
      overflow: auto;
      display: flex;
      flex-direction: column;
      gap: var(--tm-space-10);
    }
    .mp legend { padding: 0; margin-bottom: var(--tm-space-10); }
    .mp__empty { margin: 0; color: var(--mat-sys-on-surface-variant); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MultiPickComponent {
  readonly legend = input.required<string>();
  readonly options = input.required<PickOption[]>();
  readonly emptyText = input('Nothing to choose from yet.');
  readonly value = model<string[]>([]);

  toggle(id: string): void {
    const v = this.value();
    this.value.set(v.includes(id) ? v.filter(x => x !== id) : [...v, id]);
  }
}
