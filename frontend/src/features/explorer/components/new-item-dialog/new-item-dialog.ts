import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { IxActiveModal, IxModule } from '@siemens/ix-angular';
import { NewItemKind } from '../../state/explorer.store';

/** What the dialog is opened with. */
export interface NewItemDialogData { kind: NewItemKind }

/**
 * Asks for the name of a new project, component, feature or model (06-ui.md → Explorer).
 * Closes with the trimmed name; cancelling dismisses it. An empty name is refused on
 * submit and says what to do.
 */
@Component({
  selector: 'tm-new-item-dialog',
  imports: [IxModule],
  template: `
    <ix-modal-header>New {{ kind }}</ix-modal-header>
    <ix-modal-content>
      <ix-input [label]="'Name of the ' + kind" required
                [placeholder]="'Enter a ' + kind + ' name'"
                [helperText]="hint"
                [invalidText]="invalid() ? 'Enter a name to create the ' + kind + '.' : ''"
                [value]="name()" (valueChange)="setName($event)" (keydown.enter)="create()" />
    </ix-modal-content>
    <ix-modal-footer>
      <ix-button variant="secondary" (click)="cancel()">Cancel</ix-button>
      <ix-button variant="primary" (click)="create()">Create {{ kind }}</ix-button>
    </ix-modal-footer>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NewItemDialogComponent {
  private readonly modal = inject<IxActiveModal<NewItemDialogData, string>>(IxActiveModal);
  readonly kind: NewItemKind = this.modal.data?.kind ?? 'project';
  /** Models open on an empty canvas; the other kinds need no hint. */
  readonly hint = this.kind === 'model' ? 'Opens on an empty canvas. No template is applied.' : '';
  readonly name = signal('');
  readonly invalid = signal(false);

  setName(e: Event): void {
    this.name.set(String((e as CustomEvent<string>).detail ?? ''));
    this.invalid.set(false);
  }

  create(): void {
    const name = this.name().trim();
    if (!name) { this.invalid.set(true); return; }
    this.modal.close(name);
  }

  cancel(): void { this.modal.dismiss(); }
}
