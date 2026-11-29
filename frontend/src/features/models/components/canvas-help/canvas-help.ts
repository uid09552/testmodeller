import { ChangeDetectionStrategy, Component, output } from '@angular/core';
import { IxModule } from '@siemens/ix-angular';
import { iconClose } from '@siemens/ix-icons/icons';
import { HELP_ROWS } from '../../state/shortcuts';

/** The canvas shortcuts (`?`), listed from the same table the canvas dispatches on. */
@Component({
  selector: 'tm-canvas-help',
  imports: [IxModule],
  template: `
    <div class="help" role="dialog" aria-label="Keyboard shortcuts">
      <div class="help__head">
        <h2 class="typography-h6">Keyboard shortcuts</h2>
        <ix-icon-button variant="subtle-tertiary" size="16" [icon]="iconClose" aria-label="Close shortcuts"
                        title="Close shortcuts" (click)="closed.emit()" />
      </div>
      <table class="shortcuts typography-body-sm">
        <tbody>
          @for (s of rows; track s.id) {
            <tr><td><kbd class="typography-code-sm">{{ s.keys }}</kbd></td><td>{{ s.label }}</td></tr>
          }
        </tbody>
      </table>
      <p class="help__note typography-body-sm">Tab, arrows, F2, + / − and Ctrl+F work while the canvas has focus.</p>
    </div>`,
  styles: `
    .help {
      width: var(--si-sys-sizing-size-170); max-height: 70vh; overflow-y: auto;
      padding: var(--si-sys-sizing-spacing-y-40) var(--si-sys-sizing-spacing-x-50);
      background: var(--si-sys-color-background-1);
      border: var(--si-sys-sizing-border-width-default) solid var(--si-sys-color-border-3);
      border-radius: var(--si-sys-sizing-border-radius-sm); box-shadow: var(--si-sys-color-effects-shadow-40);
    }
    .help__head { display: flex; justify-content: space-between; align-items: center; margin-bottom: var(--si-sys-sizing-spacing-y-30); }
    .help__head h2 { margin: 0; }
    .help__note { margin: var(--si-sys-sizing-spacing-y-40) 0 0; color: var(--si-sys-color-text-secondary); }
    .shortcuts { width: 100%; border-collapse: collapse; }
    td { padding: var(--si-sys-sizing-spacing-y-10) var(--si-sys-sizing-spacing-x-20); vertical-align: top; }
    kbd {
      padding: var(--si-sys-sizing-spacing-y-10) var(--si-sys-sizing-spacing-x-30);
      border: var(--si-sys-sizing-border-width-default) solid var(--si-sys-color-border-3);
      border-radius: var(--si-sys-sizing-border-radius-sm); white-space: nowrap;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CanvasHelpComponent {
  readonly rows = HELP_ROWS;
  readonly closed = output<void>();
  readonly iconClose = iconClose;
}
