import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { fv } from '../../../../core/ui/form-events';
import { ToastService } from '../../../../core/ui/toast';
import { MessageBarComponent } from '../../../../shared/components/message-bar/message-bar';
import { errorMessage, ThreatModelStore } from '../../state/threat-model.store';

/** The shortest description worth sending to the assistant. */
export const MIN_DESCRIPTION = 20;

/**
 * "Describe your service" (ADR 0063): a few sentences become an AI proposal of zones, components and flows through the
 * existing proposal call. Nothing is saved until the proposal is accepted in the AI panel (AGENTS.md rule 8).
 */
@Component({
  selector: 'tm-describe-dialog',
  imports: [MatDialogModule, MatButtonModule, MatFormFieldModule, MatInputModule, MatProgressSpinnerModule, MessageBarComponent],
  template: `
    <h2 mat-dialog-title>Describe your service</h2>
    <mat-dialog-content>
      @if (error(); as err) { <tm-message-bar type="danger" role="alert">{{ err }}</tm-message-bar> }
      <p class="tm-body-sm hint">
        Say in a few sentences what the service does, what it is made of and who uses it. The assistant proposes zones, components and
        data flows. You review the proposal; nothing is saved until you accept it.
      </p>
      <mat-form-field class="wide">
        <mat-label>Description</mat-label>
        <textarea matInput rows="6" maxlength="2000" [value]="text()" (input)="text.set(fv.str($event))"></textarea>
        <mat-hint>At least {{ min }} characters</mat-hint>
      </mat-form-field>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button type="button" matButton mat-dialog-close>Cancel</button>
      <button type="button" matButton="filled" [disabled]="text().trim().length < min || busy()" [attr.aria-busy]="busy()" (click)="propose()">
        @if (busy()) { <mat-spinner diameter="16" aria-label="Asking the assistant" /> }
        Propose architecture
      </button>
    </mat-dialog-actions>
  `,
  styles: `
    .hint { color: var(--mat-sys-on-surface-variant); }
    .wide { width: 100%; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DescribeDialogComponent {
  readonly fv = fv;
  readonly min = MIN_DESCRIPTION;
  private readonly store = inject(ThreatModelStore);
  private readonly toasts = inject(ToastService);
  private readonly ref = inject(MatDialogRef<DescribeDialogComponent>);

  readonly text = signal('');
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);

  async propose(): Promise<void> {
    this.error.set(null);
    this.busy.set(true);
    try {
      const found = await this.store.requestProposals('tm-architecture', this.text().trim(), []);
      this.toasts.show({
        message: found.length ? 'The assistant made a proposal. Review it in the AI panel.' : 'The assistant had nothing to propose. Add more detail and try again.',
        type: found.length ? 'success' : 'info',
      });
      if (found.length) this.ref.close(true);
    } catch (e) {
      this.error.set(errorMessage(e));
    } finally {
      this.busy.set(false);
    }
  }
}
