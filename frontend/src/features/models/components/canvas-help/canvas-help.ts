import { ChangeDetectionStrategy, Component } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialogModule } from '@angular/material/dialog';
import { HELP_ROWS } from '../../state/shortcuts';

/**
 * The canvas shortcuts (`?`), listed from the same table the canvas dispatches on.
 * Opened in a `MatDialog` by the canvas; it closes through its Close action or Escape.
 */
@Component({
  selector: 'tm-canvas-help',
  imports: [MatButtonModule, MatDialogModule],
  template: `
    <h2 mat-dialog-title class="tm-h6">Keyboard shortcuts</h2>
    <mat-dialog-content>
      <table class="shortcuts tm-body-sm">
        <tbody>
          @for (s of rows; track s.id) {
            <tr><td><kbd class="tm-code-sm">{{ s.keys }}</kbd></td><td>{{ s.label }}</td></tr>
          }
        </tbody>
      </table>
      <p class="help__note tm-body-sm">Tab, arrows, F2, + / − and Ctrl+F work while the canvas has focus.</p>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button matButton="filled" mat-dialog-close>Close</button>
    </mat-dialog-actions>`,
  styles: `
    :host { display: block; width: var(--tm-size-170); max-width: 100%; }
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
}
