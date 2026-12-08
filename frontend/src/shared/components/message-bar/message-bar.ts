import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';

export type MessageType = 'information' | 'success' | 'warning' | 'danger';

const ICON: Record<MessageType, string> = { information: 'info', success: 'check_circle', warning: 'warning', danger: 'error' };

/**
 * A persistent notice in the page: `<tm-message-bar type="danger">Could not load. Try again.</tm-message-bar>`.
 * It always carries an icon (status is never colour-only); errors are announced as alerts.
 * `[dismissible]="true"` adds a close button and emits `dismissed`.
 */
@Component({
  selector: 'tm-message-bar',
  imports: [MatIconModule, MatButtonModule],
  template: `
    @if (!hidden()) {
      <div class="bar tm-body" [class]="'bar bar--' + type()" [attr.role]="type() === 'danger' ? 'alert' : 'status'">
        <mat-icon aria-hidden="true">{{ icon() }}</mat-icon>
        <div class="bar__text"><ng-content /></div>
        @if (retryable()) {
          <button matButton type="button" (click)="retry.emit()">Try again</button>
        }
        @if (dismissible()) {
          <button matIconButton type="button" aria-label="Dismiss message" (click)="dismiss()"><mat-icon>close</mat-icon></button>
        }
      </div>
    }
  `,
  styles: `
    :host { display: block; }
    .bar { display: flex; align-items: center; gap: var(--tm-space-40); padding: var(--tm-space-30) var(--tm-space-40);
           border-radius: var(--mat-sys-corner-small); background: var(--mat-sys-secondary-container); color: var(--mat-sys-on-secondary-container); }
    .bar__text { flex: 1; min-width: 0; }
    .bar--danger { background: var(--mat-sys-error-container); color: var(--mat-sys-on-error-container); }
    .bar--warning { background: var(--tm-warning-container); color: var(--tm-warning); }
    .bar--success { background: var(--tm-success-container); color: var(--tm-success); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MessageBarComponent {
  readonly type = input<MessageType>('information');
  readonly dismissible = input<boolean>(false);
  /** Adds a *Try again* button for an error that a second attempt can fix. */
  readonly retryable = input<boolean>(false);
  readonly retry = output<void>();
  readonly dismissed = output<void>();
  protected readonly hidden = signal(false);
  protected readonly icon = computed(() => ICON[this.type()]);

  dismiss(): void {
    this.hidden.set(true);
    this.dismissed.emit();
  }
}
