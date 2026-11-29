import {
  ChangeDetectionStrategy, Component, computed, ElementRef, inject, input, output, signal, viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { IxModule, ToastService } from '@siemens/ix-angular';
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
  imports: [IxModule, RouterLink],
  template: `
    @if (kinds().length) {
      <section class="ai" aria-label="AI assistant">
        <header class="ai__head">
          <h3 class="typography-h5">AI assistant</h3>
          <ix-button variant="secondary" (click)="open.set(!open())" [attr.aria-expanded]="open()"
                     aria-controls="ai-panel">AI suggestions</ix-button>
        </header>

        @if (open()) {
          <div id="ai-panel" class="ai__panel">
          <p class="typography-body-sm ai__sub">
            Proposals follow NIST SP 800-34 and BSI 200-4 and what this IT service holds. Nothing is saved
            until you accept it. Never put secrets into a plan.
            @if (stage() === 'service') { Objectives are derived from the business impact analysis. }
          </p>
          @if (kinds().length > 1) {
            <ix-select label="Propose" [value]="kind()" (valueChange)="pickKind($event)">
              @for (k of kinds(); track k) { <ix-select-item [value]="k" [label]="title(k)" /> }
            </ix-select>
          }
          <ix-textarea label="Instruction (optional)" textareaRows="2" textareaWidth="100%" [maxLength]="2000"
                       helperText="For example: focus on the database, or on suppliers."
                       [value]="prompt()" (valueChange)="setPrompt($event)" />
          <div><ix-button #askButton variant="secondary" [loading]="busy()" (click)="ask()">Ask for proposals</ix-button></div>

          @if (error(); as err) {
            <ix-message-bar type="danger" [persistent]="true">
              {{ err }}
              @if (noProvider()) { <a routerLink="/settings">Open the settings</a> }
            </ix-message-bar>
          }
          </div>
        }

        <div class="ai__cards" aria-live="polite" aria-atomic="false">
        @if (asked() && cards().length === 0 && !busy() && !error()) {
          <p class="typography-body">No proposals. Change the instruction and ask again.</p>
        }
        @for (c of cards(); track c.id; let first = $first) {
          <ix-card class="ai__card" variant="outline" role="group" [attr.aria-labelledby]="'ai-card-' + c.id">
            <ix-card-content>
              <div class="ai__card-head">
                <ix-pill variant="information">Proposal</ix-pill>
                <h4 class="typography-body-sbold" [id]="'ai-card-' + c.id">{{ c.title }}</h4>
              </div>
              @if (c.draft.rationale) {
                <p class="typography-body-paragraph">{{ c.draft.rationale }}</p>
              }
              <ul class="typography-body-sm ai__lines">
                @for (l of c.lines; track $index) { <li>{{ l }}</li> }
              </ul>
              @if (c.error) { <ix-message-bar type="danger" [persistent]="true">{{ c.error }}</ix-message-bar> }
              <div class="ai__actions">
                <ix-button variant="secondary" [disabled]="c.busy" (click)="reject(c)"
                           [attr.aria-label]="'Reject ' + c.title">Reject</ix-button>
                <ix-button [variant]="first ? 'primary' : 'secondary'" [loading]="c.busy" (click)="accept(c)"
                           [attr.aria-label]="'Accept ' + c.title">Accept</ix-button>
              </div>
            </ix-card-content>
          </ix-card>
        }
        </div>
      </section>
    }
  `,
  styles: `
    .ai { display: flex; flex-direction: column; gap: var(--si-sys-sizing-spacing-y-40);
      padding-top: var(--si-sys-sizing-spacing-y-40);
      border-top: var(--si-sys-sizing-border-width-default) solid var(--si-sys-color-border-4); }
    .ai__head { display: flex; align-items: center; justify-content: space-between; gap: var(--si-sys-sizing-spacing-x-40); }
    .ai__sub { color: var(--si-sys-color-text-secondary); }
    .ai__card { display: block; width: 100%; max-width: 75ch; --ix-card-width: 100%; }
    .ai__cards, .ai__panel { display: flex; flex-direction: column; gap: var(--si-sys-sizing-spacing-y-40); }
    h4 { margin: 0; }
    .ai__card ix-card-content { display: flex; flex-direction: column; gap: var(--si-sys-sizing-spacing-y-40);
      padding: var(--si-sys-sizing-spacing-y-40) var(--si-sys-sizing-spacing-x-60); }
    .ai__card-head { display: flex; align-items: center; gap: var(--si-sys-sizing-spacing-x-40); }
    .ai__lines { margin: 0; padding-left: var(--si-sys-sizing-spacing-x-60); }
    .ai__actions { display: flex; justify-content: flex-end; gap: var(--si-sys-sizing-spacing-x-40); }
    a { color: var(--si-sys-color-text-accent); text-decoration: underline; }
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
  readonly open = signal(false);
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

  pickKind(e: Event): void {
    const v = (e as CustomEvent<string | string[]>).detail;
    const k = String(Array.isArray(v) ? v[0] : v);
    if (this.kinds().includes(k)) this.chosen.set(k);
  }

  setPrompt(e: Event): void {
    this.prompt.set(String((e as CustomEvent<string>).detail ?? ''));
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
      const next = root?.querySelector('.ai__card ix-button') as HTMLElement | null;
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
