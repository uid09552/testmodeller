import {
  ChangeDetectionStrategy, Component, computed, ElementRef, inject, input, model, output, signal, viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSelectModule } from '@angular/material/select';
import { fv } from '../../../core/ui/form-events';
import { ToastService } from '../../../core/ui/toast';
import { MessageBarComponent, StatusPillComponent } from '../../../shared/components';
import { ApiError } from '../../../core/api/api-error';
import { Draft, DrApi, ItemKind, ServiceInput } from '../../../core/api/dr-api';
import { errorMessage } from '../../threat-model/state/threat-model.store';
import { AI_KINDS, KINDS, summarize } from '../state/dr-config';

interface Card {
  id: number;
  draft: Draft;
  title: string;
  lines: string[];
  busy: boolean;
  error: string | null;
}

/**
 * The disaster recovery assistant of a guide stage. It asks the AI provider for drafts that follow
 * NIST SP 800-34 and BSI 200-4 and fit what the IT service holds already. A draft is only a
 * proposal: nothing is stored until the owner accepts it, and accepting creates the item through
 * the normal route, with all its checks (AGENTS.md rule 8; DESIGN.md → AI proposals).
 */
@Component({
  selector: 'tm-dr-assistant',
  imports: [MatButtonModule, MatCardModule, MatFormFieldModule, MatInputModule, MatProgressSpinnerModule,
    MatSelectModule, MessageBarComponent, RouterLink, StatusPillComponent],
  template: `
    @if (kinds().length) {
      <section class="ai" aria-label="AI assistant">
        <header class="ai__head">
          <h3 class="tm-h5">AI assistant</h3>
          <button matButton type="button" (click)="open.set(!open())" [attr.aria-expanded]="open()"
                  aria-controls="ai-panel">{{ open() ? 'Hide' : 'Show' }}</button>
        </header>

        @if (open()) {
          <div id="ai-panel" class="ai__panel">
          <p class="tm-body-sm ai__sub">
            Proposals follow NIST SP 800-34 and BSI 200-4 and what this IT service holds. Nothing is saved
            until you accept it. Never put secrets into a plan.
            @if (stage() === 'service') { Objectives are derived from the business impact analysis. }
          </p>
          @if (kinds().length > 1) {
            <mat-form-field>
              <mat-label>Propose</mat-label>
              <mat-select [value]="kind()" (selectionChange)="pickKind($event)">
                @for (k of kinds(); track k) { <mat-option [value]="k">{{ title(k) }}</mat-option> }
              </mat-select>
            </mat-form-field>
          }
          <mat-form-field>
            <mat-label>Instruction (optional)</mat-label>
            <textarea matInput rows="2" maxlength="2000" [value]="prompt()" (input)="setPrompt($event)"></textarea>
            <mat-hint>For example: focus on the database, or on suppliers.</mat-hint>
          </mat-form-field>
          <div>
            <button #askButton matButton="outlined" type="button" [disabled]="busy()"
                    [attr.aria-busy]="busy()" (click)="ask()">
              @if (busy()) { <mat-spinner diameter="16" aria-label="Asking" /> }
              Ask for proposals
            </button>
          </div>

          @if (error(); as err) {
            <tm-message-bar type="danger">
              {{ err }}
              @if (noProvider()) { <a routerLink="/settings">Open the settings</a> }
            </tm-message-bar>
          }
          </div>
        }

        <div class="ai__cards" aria-live="polite" aria-atomic="false">
        @if (asked() && cards().length === 0 && !busy() && !error()) {
          <p class="tm-body">No proposals. Change the instruction and ask again.</p>
        }
        @for (c of cards(); track c.id; let first = $first) {
          <mat-card class="ai__card" appearance="outlined" role="group" [attr.aria-labelledby]="'ai-card-' + c.id">
            <mat-card-content class="ai__card-body">
              <div class="ai__card-head">
                <tm-pill variant="information" icon="auto_awesome">Proposal</tm-pill>
                <h4 class="tm-body-sbold" [id]="'ai-card-' + c.id">{{ c.title }}</h4>
              </div>
              @if (c.draft.rationale) {
                <p class="tm-body-paragraph">{{ c.draft.rationale }}</p>
              }
              <ul class="tm-body-sm ai__lines">
                @for (l of c.lines; track $index) { <li>{{ l }}</li> }
              </ul>
              @if (c.error) { <tm-message-bar type="danger">{{ c.error }}</tm-message-bar> }
              <div class="ai__actions">
                <button matButton="outlined" type="button" [disabled]="c.busy" (click)="reject(c)"
                        [attr.aria-label]="'Reject ' + c.title">Reject</button>
                <button [matButton]="first ? 'filled' : 'outlined'" type="button" [disabled]="c.busy"
                        [attr.aria-busy]="c.busy" (click)="accept(c)" [attr.aria-label]="'Accept ' + c.title">
                  @if (c.busy) { <mat-spinner diameter="16" aria-hidden="true" /> }
                  Accept
                </button>
              </div>
            </mat-card-content>
          </mat-card>
        }
        </div>
      </section>
    }
  `,
  styles: `
    .ai { display: flex; flex-direction: column; gap: var(--tm-space-40);
      padding-top: var(--tm-space-40);
      border-top: var(--tm-border-default) solid var(--mat-sys-outline-variant); }
    .ai__head { display: flex; align-items: center; justify-content: space-between; gap: var(--tm-space-40); }
    .ai__sub { color: var(--mat-sys-on-surface-variant); }
    .ai__card { display: block; width: 100%; max-width: 75ch; }
    .ai__cards, .ai__panel { display: flex; flex-direction: column; gap: var(--tm-space-40); }
    h4 { margin: 0; }
    .ai__card-body { display: flex; flex-direction: column; gap: var(--tm-space-40);
      padding: var(--tm-space-40) var(--tm-space-60); }
    .ai__card-head { display: flex; align-items: center; gap: var(--tm-space-40); }
    .ai__lines { margin: 0; padding-left: var(--tm-space-60); }
    .ai__actions { display: flex; justify-content: flex-end; gap: var(--tm-space-40); }
    a { color: var(--mat-sys-primary); text-decoration: underline; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DrAssistantComponent {
  private readonly api = inject(DrApi);
  private readonly toasts = inject(ToastService);

  readonly stage = input.required<string>();
  readonly serviceId = input.required<string | null>();
  /** Fires after a proposal was accepted and the item created. */
  readonly accepted = output<void>();
  /** Whether proposals are waiting for a decision. */
  readonly pending = output<boolean>();

  readonly kinds = computed<string[]>(() => AI_KINDS[this.stage()] ?? []);
  /** Whether the panel is open; two-way, so the page's AI button (always last in its header) can open it. */
  readonly open = model(false);
  private readonly chosen = signal<string | null>(null);
  readonly kind = computed<string>(() => this.chosen() ?? this.kinds()[0]);
  readonly prompt = signal('');
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly noProvider = signal(false);
  readonly cards = signal<Card[]>([]);
  /** A request was answered, so an empty list means "no proposals", not "not asked yet". */
  readonly asked = signal(false);
  private readonly askButton = viewChild<ElementRef<HTMLElement>>('askButton');
  private nextId = 1;

  title(k: string): string {
    return k === 'profile' ? 'Objectives' : (KINDS[k]?.title ?? k);
  }

  pickKind(e: unknown): void {
    const k = fv.str(e);
    if (this.kinds().includes(k)) this.chosen.set(k);
  }

  setPrompt(e: Event): void {
    this.prompt.set(fv.str(e));
  }

  async ask(): Promise<void> {
    const service = this.serviceId();
    if (!service || this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    this.noProvider.set(false);
    try {
      const answer = await this.api.assistant(service, {
        stage: this.stage(), kind: this.kind(), prompt: this.prompt().trim() || undefined,
      });
      this.cards.set(answer.proposals.map(draft => ({
        id: this.nextId++, draft, ...summarize(draft.kind, draft.data), busy: false, error: null,
      })));
      this.asked.set(true);
      this.pending.emit(this.cards().length > 0);
    } catch (e) {
      this.noProvider.set(e instanceof ApiError && e.status === 503);
      this.error.set(errorMessage(e));
    } finally {
      this.busy.set(false);
    }
  }

  private drop(c: Card): void {
    this.cards.update(all => all.filter(x => x.id !== c.id));
    this.pending.emit(this.cards().length > 0);
    // The card the user acted on is gone: keep focus in the panel, on the next card's action or on Ask.
    setTimeout(() => {
      const root = this.askButton()?.nativeElement.closest('section');
      const next = root?.querySelector('.ai__card button:not([disabled])') as HTMLElement | null;
      (next ?? this.askButton()?.nativeElement)?.focus();
    });
  }

  private patch(c: Card, change: Partial<Card>): void {
    this.cards.update(all => all.map(x => (x.id === c.id ? { ...x, ...change } : x)));
  }

  reject(c: Card): void {
    this.drop(c);
  }

  /** Creates the item through the normal route: the same validation, tenant checks and audit. */
  async accept(c: Card): Promise<void> {
    const service = this.serviceId();
    if (!service || c.busy) return;
    this.patch(c, { busy: true, error: null });
    try {
      if (c.draft.kind === 'profile') {
        // The profile is replaced as a whole: keep what the proposal leaves alone (the owner).
        const current = await this.api.getService(service);
        const { owner, criticality, mtpdMinutes, rtoMinutes, rpoMinutes } = current;
        await this.api.updateService(service, current.version, {
          criticality, mtpdMinutes, rtoMinutes, rpoMinutes, ...(c.draft.data as ServiceInput), owner,
        });
      } else {
        await this.api.createItem(service, c.draft.kind as ItemKind, c.draft.data);
      }
      this.toasts.show({ message: `${c.title} added`, type: 'success' });
      this.drop(c);
      this.accepted.emit();
    } catch (e) {
      this.patch(c, { busy: false, error: errorMessage(e) });
    }
  }
}
