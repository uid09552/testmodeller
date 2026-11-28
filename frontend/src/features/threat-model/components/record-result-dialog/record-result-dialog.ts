import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import {
  IxActiveModal, IxButton, IxInput, IxMessageBar, IxModalContent, IxModalFooter, IxModalHeader,
  IxSelect, IxSelectItem,
} from '@siemens/ix-angular/standalone';
import { SecurityTestOutcome } from '../../../../core/api/threat-model-api';
import { errorMessage } from '../../state/threat-model.store';
import { label } from '../../state/threat-model-view';

/** What the dialog is opened with. `save` stores the result and rejects with the reason. */
export interface RecordResultDialogData {
  heading: string;
  save: (outcome: SecurityTestOutcome, note: string | undefined) => Promise<unknown>;
}

/** "Record result" of a security test (FR-075): an outcome and an optional note. */
@Component({
  selector: 'tm-record-result-dialog',
  imports: [
    IxButton, IxInput, IxMessageBar, IxModalContent, IxModalFooter, IxModalHeader, IxSelect,
    IxSelectItem,
  ],
  template: `
    <ix-modal-header>Result of {{ data.heading }}</ix-modal-header>
    <ix-modal-content>
      <div class="rec">
        <ix-select label="Outcome" [value]="outcome()" (valueChange)="setOutcome($event)">
          @for (o of outcomes; track o) {
            <ix-select-item [value]="o" [label]="label(o)" />
          }
        </ix-select>
        <ix-input label="Note" helperText="Optional." [maxLength]="2000"
                  [value]="note()" (valueChange)="setNote($event)" />
        @if (error(); as err) {
          <ix-message-bar type="danger" [persistent]="true">{{ err }}</ix-message-bar>
        }
      </div>
    </ix-modal-content>
    <ix-modal-footer>
      <ix-button variant="secondary" (click)="cancel()">Cancel</ix-button>
      <ix-button variant="primary" [loading]="busy()" (click)="record()">Record</ix-button>
    </ix-modal-footer>
  `,
  styles: `
    .rec { display: flex; flex-direction: column; gap: var(--si-sys-sizing-spacing-y-40); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RecordResultDialogComponent {
  private readonly modal = inject<IxActiveModal<RecordResultDialogData, boolean>>(IxActiveModal);
  readonly data = this.modal.data!;
  readonly outcomes: SecurityTestOutcome[] = ['passed', 'failed', 'not-run'];
  readonly label = label;
  readonly outcome = signal<SecurityTestOutcome>('passed');
  readonly note = signal('');
  readonly error = signal<string | null>(null);
  readonly busy = signal(false);

  setOutcome(e: Event): void {
    const v = (e as CustomEvent<string | string[]>).detail;
    const o = (Array.isArray(v) ? v[0] : v) as SecurityTestOutcome;
    if (this.outcomes.includes(o)) this.outcome.set(o);
  }

  setNote(e: Event): void {
    this.note.set(String((e as CustomEvent<string>).detail ?? ''));
  }

  async record(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      await this.data.save(this.outcome(), this.note().trim() || undefined);
      this.modal.close(true);
    } catch (e) {
      this.error.set(errorMessage(e));
    } finally {
      this.busy.set(false);
    }
  }

  cancel(): void {
    this.modal.dismiss(false);
  }
}
