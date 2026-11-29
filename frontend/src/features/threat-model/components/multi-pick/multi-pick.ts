import { ChangeDetectionStrategy, Component, input, model } from '@angular/core';
import { IxModule } from '@siemens/ix-angular';

export interface PickOption { id: string; label: string }

/** A labelled list of checkboxes choosing ids, e.g. the assets of a component. */
@Component({
  selector: 'tm-multi-pick',
  imports: [IxModule],
  template: `
    <fieldset class="mp">
      <legend class="typography-body-sbold">{{ legend() }}</legend>
      @for (o of options(); track o.id) {
        <ix-checkbox class="mp__row" [label]="o.label" [checked]="value().includes(o.id)"
                     (checkedChange)="toggle(o.id)" />
      } @empty {
        <p class="mp__empty typography-body-sm">{{ emptyText() }}</p>
      }
    </fieldset>
  `,
  styles: `
    .mp {
      border: 0;
      padding: 0;
      margin: 0;
      min-width: 0;
      max-height: var(--si-sys-sizing-size-150);
      overflow: auto;
      display: flex;
      flex-direction: column;
      gap: var(--si-sys-sizing-spacing-y-10);
    }
    .mp legend { padding: 0; margin-bottom: var(--si-sys-sizing-spacing-y-10); }
    .mp__empty { margin: 0; color: var(--si-sys-color-text-secondary); }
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
