import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/**
 * Page title row: `<tm-page-header title="Test cases" subtitle="…"> <button matButton="filled">New</button> </tm-page-header>`.
 * Projected content (the page's actions) sits on the right. The title is the page's `h1`.
 */
@Component({
  selector: 'tm-page-header',
  template: `
    <div class="head__text">
      <h1 class="tm-h2">{{ title() }}</h1>
      @if (subtitle()) { <p class="tm-body head__sub">{{ subtitle() }}</p> }
    </div>
    <div class="head__actions"><ng-content /></div>
  `,
  styles: `
    :host { display: flex; align-items: flex-start; justify-content: space-between; gap: var(--tm-space-50); flex-wrap: wrap; }
    .head__sub { color: var(--mat-sys-on-surface-variant); }
    .head__actions { display: flex; align-items: center; gap: var(--tm-space-30); flex-wrap: wrap; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PageHeaderComponent {
  readonly title = input.required<string>();
  readonly subtitle = input<string>('');
}
