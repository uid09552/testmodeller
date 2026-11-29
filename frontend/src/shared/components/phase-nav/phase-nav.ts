import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatIconModule } from '@angular/material/icon';
import { MatListModule } from '@angular/material/list';
import { StateDotComponent, type DotState } from '../state-dot/state-dot';

/** One page of a view: where it goes, and how far it is (null: nothing to complete). */
export interface PhaseItem { key: string; label: string; icon: string; link: unknown[]; state: DotState | null }

/** A phase of the work and the pages that belong to it. */
export interface Phase { key: string; label: string; items: PhaseItem[] }

/** The definition of a phase, before links and states are known. */
export interface PhaseDef { key: string; label: string; items: { key: string; label: string; icon: string }[] }

/** Adds the link and the state of each page to the phase definitions. */
export function toPhases(
  defs: readonly PhaseDef[], link: (key: string) => unknown[], states: Record<string, DotState>,
): Phase[] {
  return defs.map(d => ({
    key: d.key, label: d.label,
    items: d.items.map(i => ({ ...i, link: link(i.key), state: states[i.key] ?? null })),
  }));
}

/** A phase is done when every page that can be completed is, open when none has been started, else started. */
export function phaseState(p: Phase): DotState | null {
  const states = p.items.map(i => i.state).filter((s): s is DotState => s !== null);
  if (states.length === 0) return null;
  if (states.every(s => s === 'done')) return 'done';
  return states.every(s => s === 'open') ? 'open' : 'started';
}

/** The first page that is not done yet, or null when all are (the "next step"). */
export function nextStep(phases: readonly Phase[]): PhaseItem | null {
  return phases.flatMap(p => p.items).find(i => i.state !== null && i.state !== 'done') ?? null;
}

/**
 * Phase-based navigation of a view with many pages: a one-line stepper of the phases (the recommended order and the
 * progress, each step links to the first page of its phase) and, below it, the quick links: a card per phase with
 * a direct link to every page and its status. Navigation stays free; nothing is locked. The quick links collapse to
 * give the work more room, and the choice is remembered.
 */
@Component({
  selector: 'tm-phase-nav',
  imports: [MatButtonModule, MatCardModule, MatIconModule, MatListModule, RouterLink, StateDotComponent],
  template: `
    <nav class="pn" [attr.aria-label]="label()">
      <ol class="row g-0 m-0 tm-tour" aria-label="Phases">
        @for (p of view(); track p.key; let i = $index) {
          <li class="col tm-tour__item" [class.tm-tour__item--after-done]="i > 0 && view()[i - 1].state === 'done'">
            <a class="tm-tour__step" [routerLink]="p.items[0].link"
               [attr.aria-current]="p.current ? 'step' : null"
               [attr.aria-label]="(i + 1) + '. ' + p.label + ', ' + stateWord(p.state)"
               [attr.title]="p.label + ': ' + stateWord(p.state)">
              <span class="tm-tour__dot" [class.tm-tour__dot--done]="p.state === 'done'"
                    [class.tm-tour__dot--started]="p.state === 'started'">
                @if (p.state === 'done') { <mat-icon aria-hidden="true">check</mat-icon> }
                @else if (p.state === 'started') { <mat-icon aria-hidden="true">more_horiz</mat-icon> }
                @else { <span class="tm-body-sm-sbold" aria-hidden="true">{{ i + 1 }}</span> }
              </span>
              <span class="tm-tour__label tm-body-sm">{{ p.label }}</span>
            </a>
          </li>
        }
      </ol>

      <div class="pn__head">
        <button matButton type="button" [attr.aria-expanded]="open()" [attr.aria-controls]="id"
                (click)="toggle()">
          <mat-icon aria-hidden="true">{{ open() ? 'expand_less' : 'expand_more' }}</mat-icon>
          Quick links
        </button>
        @if (!open()) { <span class="tm-body-sm pn__now">{{ currentLabel() }}</span> }
      </div>

      @if (open()) {
        <div class="row g-2 m-0 pn__cards" [id]="id">
          @for (p of view(); track p.key; let i = $index) {
            <div class="col-12 col-md-6 col-xl">
              <mat-card appearance="outlined" class="pn__card" [class.pn__card--current]="p.current">
                <mat-card-header class="pn__card-head">
                  <span class="tm-body-sbold">{{ i + 1 }}. {{ p.label }}</span>
                  <span class="tm-body-sm pn__count">{{ p.items.length }} {{ p.items.length === 1 ? 'section' : 'sections' }}</span>
                </mat-card-header>
                <mat-nav-list [attr.aria-label]="p.label">
                  @for (it of p.items; track it.key) {
                    <a mat-list-item [routerLink]="it.link" [activated]="it.key === current()"
                       [attr.aria-current]="it.key === current() ? 'page' : null">
                      <mat-icon matListItemIcon aria-hidden="true">{{ it.icon }}</mat-icon>
                      <span matListItemTitle>{{ it.label }}</span>
                      @if (it.state) { <tm-state-dot matListItemMeta [state]="it.state" /> }
                    </a>
                  }
                </mat-nav-list>
              </mat-card>
            </div>
          }
        </div>
      }
    </nav>
  `,
  styles: `
    .pn__head { display: flex; align-items: center; gap: var(--tm-space-40); padding: 0 var(--tm-space-50); }
    .pn__now, .pn__count { color: var(--mat-sys-on-surface-variant); }
    .pn__cards { padding: 0 var(--tm-space-50) var(--tm-space-40); }
    .pn__card { height: 100%; }
    .pn__card--current { border-color: var(--mat-sys-primary); }
    .pn__card-head { display: flex; align-items: baseline; justify-content: space-between; gap: var(--tm-space-30);
      padding: var(--tm-space-40) var(--tm-space-40) 0; }
    .tm-tour { padding: var(--tm-space-20) var(--tm-space-50); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PhaseNavComponent {
  readonly phases = input.required<Phase[]>();
  /** The key of the page showing, or null (the page belongs to no phase). */
  readonly current = input<string | null>(null);
  readonly label = input('Sections');
  /** localStorage key that remembers whether the quick links are open. */
  readonly storageKey = input('tm-phase-nav');

  readonly id = `pn-${Math.random().toString(36).slice(2, 8)}`;
  private readonly collapsed = signal<boolean | null>(null);
  readonly open = computed(() => !(this.collapsed() ?? this.stored()));

  readonly view = computed(() => this.phases().map(p => ({
    ...p, state: phaseState(p), current: p.items.some(i => i.key === this.current()),
  })));
  readonly currentLabel = computed(() => {
    const p = this.view().find(x => x.current);
    const it = p?.items.find(i => i.key === this.current());
    return it && p ? `${p.label} › ${it.label}` : '';
  });

  stateWord(s: DotState | null): string {
    return s === 'done' ? 'done' : s === 'started' ? 'in progress' : 'not started';
  }

  toggle(): void {
    const next = this.open();
    this.collapsed.set(next);
    try { localStorage.setItem(this.storageKey(), next ? '1' : '0'); } catch { /* storage may be blocked */ }
  }

  private stored(): boolean {
    try { return localStorage.getItem(this.storageKey()) === '1'; } catch { return false; }
  }
}
