import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTooltipModule } from '@angular/material/tooltip';
import { ConfirmService } from '../../../../core/ui/confirm';
import { ToastService } from '../../../../core/ui/toast';
import { TicketKind } from '../../../../core/api/tracker-api';
import { StatusPillComponent } from '../../../../shared/components/status-pill/status-pill';
import { TrackerStore } from '../../state/tracker.store';

/**
 * The ticket of a threat or a control in the issue tracker (ADR 0048): a link with its status, or
 * an action that creates it. Nothing is shown for a project without a tracker connection except a
 * hint, and nothing for an item that is not saved yet.
 */
@Component({
  selector: 'tm-ticket',
  imports: [MatButtonModule, MatIconModule, MatProgressSpinnerModule, MatTooltipModule, StatusPillComponent],
  template: `
    @if (targetId()) {
      <section class="ticket" aria-labelledby="ticket-title">
        <h3 id="ticket-title" class="tm-h6">Ticket</h3>
        @if (ticket(); as t) {
          <div class="ticket__row">
            <a class="tm-body" [href]="t.url" target="_blank" rel="noopener noreferrer">
              {{ t.externalId }}<span class="ticket__sr"> (opens the tracker in a new tab)</span>
            </a>
            <tm-pill [variant]="t.done ? 'success' : 'neutral'" [outline]="!t.done"
                     [icon]="t.done ? 'check_circle' : 'pending'">{{ t.status || 'Open' }}</tm-pill>
            <span class="ticket__spacer"></span>
            <button matIconButton type="button" aria-label="Unlink the ticket"
                    matTooltip="Unlink (the work item stays in the tracker)" (click)="unlink()">
              <mat-icon>link_off</mat-icon>
            </button>
          </div>
          @if (t.lastError) {
            <p class="tm-body-sm ticket__error" role="status">
              <mat-icon aria-hidden="true">error</mat-icon>The last status check failed: {{ t.lastError }}
            </p>
          }
        } @else if (store.tracker(); as tr) {
          <div class="ticket__row">
            <button matButton="outlined" type="button" [disabled]="busy() || !tr.enabled"
                    [attr.aria-busy]="busy()" (click)="create()">
              @if (busy()) { <mat-spinner diameter="16" aria-label="Creating the ticket" /> }
              @else { <mat-icon>add_task</mat-icon> }
              Create ticket
            </button>
            <span class="tm-body-sm ticket__hint">{{ providerName() }}, project {{ tr.projectKey }}</span>
          </div>
        } @else {
          <p class="tm-body-sm ticket__hint">Connect an issue tracker (Issue tracker in the page header) to create tickets.</p>
        }
      </section>
    }
  `,
  styles: `
    .ticket { display: flex; flex-direction: column; gap: var(--tm-space-20); }
    .ticket__row { display: flex; align-items: center; gap: var(--tm-space-40); }
    .ticket__spacer { flex: 1; }
    .ticket__hint { color: var(--mat-sys-on-surface-variant); margin: 0; }
    .ticket__error { color: var(--mat-sys-error); margin: 0; display: flex; gap: var(--tm-space-20); align-items: center; }
    .ticket__sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
    a { color: var(--mat-sys-primary); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TicketComponent {
  readonly store = inject(TrackerStore);
  private readonly toast = inject(ToastService);
  private readonly confirm = inject(ConfirmService);

  readonly kind = input.required<TicketKind>();
  /** Id of the saved threat or control; unset while it is being created. */
  readonly targetId = input<string | undefined>();
  readonly busy = signal(false);

  readonly ticket = computed(() => this.store.ticketOf(this.kind(), this.targetId()));
  readonly providerName = computed(() => {
    switch (this.store.tracker()?.provider) {
      case 'azure-devops': return 'Azure DevOps';
      case 'jira-server': return 'Jira Data Center';
      default: return 'Jira Cloud';
    }
  });

  async create(): Promise<void> {
    const id = this.targetId();
    if (!id || this.busy()) return;
    this.busy.set(true);
    try {
      const t = await this.store.create(this.kind(), id);
      this.toast.show({ message: `Ticket ${t.externalId} created.`, type: 'success' });
    } catch (e) {
      this.toast.show({ message: e instanceof Error ? e.message : String(e), type: 'error' });
    } finally {
      this.busy.set(false);
    }
  }

  async unlink(): Promise<void> {
    const t = this.ticket();
    if (!t) return;
    const ok = await this.confirm.danger(
      'Unlink the ticket?',
      `${t.externalId} stays in the tracker; this only removes the link here.`,
      'Unlink',
    );
    if (!ok) return;
    try {
      await this.store.unlink(t);
    } catch (e) {
      this.toast.show({ message: e instanceof Error ? e.message : String(e), type: 'error' });
    }
  }
}
