import { PageHeaderComponent } from '../../../shared/components/page-header/page-header';
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { DrItemsListComponent } from '../components/dr-items-list';
import { KINDS } from '../state/dr-config';
import { DrContext } from '../state/dr-context';

/**
 * One page for each item kind (elements, disruptions, runbooks, DR tests…): the route's `kind`
 * data picks the config. The list itself is `tm-dr-items-list`, shared with the guide.
 */
@Component({
  selector: 'tm-dr-items-page',
  imports: [PageHeaderComponent, DrItemsListComponent],
  template: `
    <section class="dr" aria-labelledby="dr-title">
      <tm-page-header [title]="cfg().title" [subtitle]="cfg().description" titleId="dr-title"></tm-page-header>
      <tm-dr-items-list [kind]="kind" [serviceId]="ctx.selectedId()" [heading]="false" [primary]="true"
                        (changed)="ctx.reloadFacts()" />
    </section>
  `,
  styles: `
    .dr { display: flex; flex-direction: column; gap: var(--tm-space-30);
      padding: var(--tm-space-30) var(--tm-space-50); }
    .dr__sub { color: var(--mat-sys-on-surface-variant); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DrItemsPageComponent {
  readonly ctx = inject(DrContext);
  readonly kind: string = inject(ActivatedRoute).snapshot.data['kind'];
  readonly cfg = computed(() => KINDS[this.kind] ?? KINDS['elements']);
}
