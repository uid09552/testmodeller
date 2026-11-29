import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { DrItemsListComponent } from '../components/dr-items-list';
import { KINDS } from '../state/dr-config';
import { DrContext } from '../state/dr-context';
import { ServicePickerComponent } from './service-picker';

/**
 * One page for each item kind (elements, disruptions, runbooks, DR tests…): the route's `kind`
 * data picks the config. The list itself is `tm-dr-items-list`, shared with the guide.
 */
@Component({
  selector: 'tm-dr-items-page',
  imports: [DrItemsListComponent, ServicePickerComponent],
  template: `
    <section class="dr" aria-labelledby="dr-title">
      <header class="dr__head">
        <div>
          <h1 id="dr-title" class="typography-h2">{{ cfg().title }}</h1>
          <p class="typography-body-sm dr__sub">{{ cfg().description }}</p>
        </div>
        <tm-dr-service-picker />
      </header>
      <tm-dr-items-list [kind]="kind" [serviceId]="ctx.selectedId()" [heading]="false" [primary]="true" />
    </section>
  `,
  styles: `
    .dr { display: flex; flex-direction: column; gap: var(--si-sys-sizing-spacing-y-60);
      padding: var(--si-sys-sizing-spacing-y-60) var(--si-sys-sizing-spacing-x-60); }
    .dr__head { display: flex; align-items: flex-end; flex-wrap: wrap;
      gap: var(--si-sys-sizing-spacing-x-60); }
    .dr__head > div { flex: 1; min-width: var(--si-sys-sizing-size-160); }
    .dr__sub { color: var(--si-sys-color-text-secondary); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DrItemsPageComponent {
  readonly ctx = inject(DrContext);
  readonly kind: string = inject(ActivatedRoute).snapshot.data['kind'];
  readonly cfg = computed(() => KINDS[this.kind] ?? KINDS['elements']);

  constructor() {
    void this.ctx.load();
  }
}
