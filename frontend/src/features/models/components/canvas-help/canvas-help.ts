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
        <h2 class="tm-h6">Keyboard shortcuts</h2>
        <ix-icon-button variant="subtle-tertiary" size="16" [icon]="iconClose" aria-label="Close shortcuts"
                        title="Close shortcuts" (click)="closed.emit()" />
      </div>
      <table class="shortcuts tm-body-sm">
        <tbody>
          @for (s of rows; track s.id) {
            <tr><td><kbd class="tm-code-sm">{{ s.keys }}</kbd></td><td>{{ s.label }}</td></tr>
          }
        </tbody>
      </table>
      <p class="help__note tm-body-sm">Tab, arrows, F2, + / − and Ctrl+F work while the canvas has focus.</p>
    </div>`,
  styles: `
    .help {
      width: var(--tm-size-170); max-height: 70vh; overflow-y: auto;
      padding: var(--tm-space-40) var(--tm-space-50);
      background: var(--mat-sys-surface-container-low);
      border: var(--tm-border-default) solid var(--mat-sys-outline-variant);
      border-radius: var(--mat-sys-corner-extra-small); box-shadow: var(--mat-sys-level3);
    }
    .help__head { display: flex; justify-content: space-between; align-items: center; margin-bottom: var(--tm-space-30); }
    .help__head h2 { margin: 0; }
    .help__note { margin: var(--tm-space-40) 0 0; color: var(--mat-sys-on-surface-variant); }
    .shortcuts { width: 100%; border-collapse: collapse; }
    td { padding: var(--tm-space-10) var(--tm-space-20); vertical-align: top; }
    kbd {
      padding: var(--tm-space-10) var(--tm-space-30);
      border: var(--tm-border-default) solid var(--mat-sys-outline-variant);
      border-radius: var(--mat-sys-corner-extra-small); white-space: nowrap;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CanvasHelpComponent {
  readonly rows = HELP_ROWS;
  readonly closed = output<void>();
  readonly iconClose = iconClose;
}
