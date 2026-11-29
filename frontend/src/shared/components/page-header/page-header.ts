import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/**
 * Page title row, always one line: `<tm-page-header title="Test cases" subtitle="…"> <button matButton="filled">New</button> </tm-page-header>`.
 * The subtitle follows the title on the same line and is cut with an ellipsis when it does not fit (its full text
 * is the tooltip). Projected content (the page's actions) sits on the right. The title is the page's `h1`.
 */
@Component({
  selector: 'tm-page-header',
  template: `
    <div class="head__text">
      <h1 class="tm-h4" [attr.id]="titleId() || null">{{ title() }}</h1>
      @if (subtitle()) { <p class="tm-body-sm head__sub" [attr.title]="subtitle()">{{ subtitle() }}</p> }
    </div>
    <div class="head__actions"><ng-content /></div>
  `,
  styles: `
    :host { display: flex; align-items: center; justify-content: space-between; gap: var(--tm-space-30) var(--tm-space-50);
      flex-wrap: wrap; margin-bottom: var(--tm-space-30); }
    .head__text { display: flex; align-items: baseline; gap: var(--tm-space-40); flex: 1 1 var(--tm-size-170); min-width: 0; }
    h1, p { margin: 0; }
    h1 { flex: none; }
    .head__sub { color: var(--mat-sys-on-surface-variant); min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .head__actions { display: flex; align-items: center; gap: var(--tm-space-30); flex-wrap: wrap; margin-inline-start: auto; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PageHeaderComponent {
  readonly title = input.required<string>();
  readonly subtitle = input<string>('');
  /** The id of the `h1`, for a section that is labelled by it. */
  readonly titleId = input<string>('');
}
