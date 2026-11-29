import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { IxModule } from '@siemens/ix-angular';
import { DrContext } from '../state/dr-context';

/** The IT service the page works on, or a hint to create one. */
@Component({
  selector: 'tm-dr-service-picker',
  imports: [IxModule, RouterLink],
  template: `
    @if (ctx.services().length) {
      <ix-select label="IT service" [value]="ctx.selectedId() ?? ''"
                 (valueChange)="pick($event)">
        @for (s of ctx.services(); track s.id) {
          <ix-select-item [value]="s.id" [label]="s.name" />
        }
      </ix-select>
    } @else if (ctx.loaded()) {
      <p class="typography-body-sm">
        No IT service yet. <a routerLink="/disaster-recovery/services">Create one</a> first.
      </p>
    }
  `,
  styles: `
    :host { display: block; min-width: var(--si-sys-sizing-size-160); }
    a { color: var(--si-sys-color-text-accent); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ServicePickerComponent {
  readonly ctx = inject(DrContext);

  pick(e: Event): void {
    const v = (e as CustomEvent<string | string[]>).detail;
    this.ctx.select(String(Array.isArray(v) ? (v[0] ?? '') : (v ?? '')) || null);
  }
}
