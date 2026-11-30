import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
import { MatDividerModule } from '@angular/material/divider';
import { RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatIconModule } from '@angular/material/icon';
import { MatListModule } from '@angular/material/list';
import { StateDotComponent, type DotState } from '../state-dot/state-dot';

/** One page of a view: where it goes, and how far it is (null: nothing to complete). */
export interface PhaseItem {
  key: string; label: string; icon: string; link: unknown[]; state: DotState | null;
  /** Something needs a decision or work here (shown as a warning icon, with text for screen readers). */
  attention?: boolean;
}

/** A phase of the work and the pages that belong to it. */
export interface Phase { key: string; label: string; items: PhaseItem[] }

/** The definition of a phase, before links and states are known. */
export interface PhaseDef { key: string; label: string; items: { key: string; label: string; icon: string }[] }

/** Adds the link and the state of each page to the phase definitions. */
export function toPhases(
  defs: readonly PhaseDef[], link: (key: string) => unknown[], states: Record<string, DotState>,
  attention: Record<string, boolean> = {},
): Phase[] {
  return defs.map(d => ({
    key: d.key, label: d.label,
    items: d.items.map(i => ({ ...i, link: link(i.key), state: states[i.key] ?? null, attention: attention[i.key] ?? false })),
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
 * Phase-based navigation of a view with many pages, in one raised bar and a panel below it (the issue #72 mockup).
 * The bar holds the stepper of the phases (number or check, title, "N steps", the current one underlined; each step
 * links to the first page of its phase), an optional stand-alone item (`standalone`, e.g. Plan) and what the view
 * projects into it (readiness, next step). The *Quick links* panel has a card per phase with a direct link to every
 * page, its icon, its status and a warning where something needs attention. Navigation is free: nothing is locked.
 * The panel collapses to give the work room, and the choice is remembered.
 */
@Component({
  selector: 'tm-phase-nav',
  imports: [MatButtonModule, MatCardModule, MatDividerModule, MatIconModule, MatListModule, RouterLink, StateDotComponent],
  template: `
    <nav class="pn" [attr.aria-label]="label()">
      <div class="pn__bar">
        <ol class="row g-0 m-0 pn__steps" aria-label="Phases">
          @for (p of view(); track p.key; let i = $index) {
            <li class="col-6 col-md pn__step-cell" [class.pn__step-cell--current]="p.current">
              <a class="pn__step" [routerLink]="p.items[0].link"
                 [attr.aria-current]="p.current ? 'step' : null"
                 [attr.aria-label]="(i + 1) + '. ' + p.label + ', ' + p.items.length + ' ' + (p.items.length === 1 ? 'section' : 'sections') + ', ' + stateWord(p.state)">
                <span class="pn__dot" [class.pn__dot--current]="p.current" [class.pn__dot--done]="p.state === 'done'"
                      aria-hidden="true">
                  @if (p.state === 'done') { <mat-icon>check</mat-icon> } @else { {{ i + 1 }} }
                </span>
                <span class="pn__step-text">
                  <span class="tm-body-sbold pn__step-title" [attr.title]="p.label">{{ p.label }}</span>
                  <span class="tm-body-sm pn__muted">{{ p.items.length }} {{ p.items.length === 1 ? 'step' : 'steps' }}</span>
                </span>
              </a>
            </li>
          }
        </ol>
        @if (standalone(); as sa) {
          <mat-divider vertical class="pn__sep" />
          <a class="pn__standalone" [routerLink]="sa.link" [attr.aria-current]="sa.key === current() ? 'page' : null"
             [class.pn__standalone--current]="sa.key === current()">
            <mat-icon aria-hidden="true">{{ sa.icon }}</mat-icon>
            <span class="tm-body-sm">{{ sa.label }}</span>
            @if (sa.state) { <tm-state-dot [state]="sa.state" /> }
          </a>
        }
        <div class="pn__end"><ng-content /></div>
      </div>

      <section class="pn__panel" [attr.aria-label]="'Quick links'">
        <header class="pn__panel-head">
          <mat-icon aria-hidden="true">bolt</mat-icon>
          <h2 class="tm-h6 pn__panel-title">Quick links</h2>
          <span class="tm-body-sm pn__muted pn__panel-sub">
            {{ open() ? 'Jump directly to any section.' : currentLabel() }}
          </span>
          <button matButton type="button" class="pn__toggle" [attr.aria-expanded]="open()" [attr.aria-controls]="id"
                  (click)="toggle()">
            {{ open() ? 'Collapse' : 'Expand' }}
            <mat-icon iconPositionEnd aria-hidden="true">{{ open() ? 'expand_less' : 'expand_more' }}</mat-icon>
          </button>
        </header>
        @if (open()) {
          <div class="row g-2 m-0 pn__cards" [id]="id">
            @for (p of view(); track p.key; let i = $index) {
              <div class="col-12 col-md-6 col-xl">
                <mat-card appearance="outlined" class="pn__card" [class.pn__card--current]="p.current">
                  <header class="pn__card-head">
                    <span class="pn__dot" [class.pn__dot--done]="p.state === 'done'" aria-hidden="true">
                      @if (p.state === 'done') { <mat-icon>check</mat-icon> } @else { {{ i + 1 }} }
                    </span>
                    <span class="tm-body-sbold pn__card-title">{{ p.label }}</span>
                    <span class="tm-body-sm pn__muted">{{ p.items.length }} {{ p.items.length === 1 ? 'step' : 'steps' }}</span>
                  </header>
                  <mat-nav-list [attr.aria-label]="p.label">
                    @for (it of p.items; track it.key) {
                      <a mat-list-item [routerLink]="it.link" [activated]="it.key === current()"
                         [attr.aria-current]="it.key === current() ? 'page' : null">
                        <mat-icon matListItemIcon aria-hidden="true" [class.pn__warn]="it.attention">
                          {{ it.attention ? 'warning' : it.icon }}
                        </mat-icon>
                        <span matListItemTitle [attr.title]="it.label">
                          {{ it.label }}
                          @if (it.attention) { <span class="pn__sr"> (needs attention)</span> }
                        </span>
                        <span matListItemMeta class="pn__meta">
                          @if (it.state) { <tm-state-dot [state]="it.state" /> }
                          <mat-icon aria-hidden="true">chevron_right</mat-icon>
                        </span>
                      </a>
                    }
                  </mat-nav-list>
                </mat-card>
              </div>
            }
          </div>
        }
      </section>
    </nav>
  `,
  styles: `
    :host { display: block; }
    .pn { display: flex; flex-direction: column; gap: var(--tm-space-30); padding: var(--tm-space-30) var(--tm-space-50); }
    .pn__muted { color: var(--mat-sys-on-surface-variant); white-space: nowrap; }
    .pn__sr { position: absolute; width: var(--tm-space-10); height: var(--tm-space-10); overflow: hidden;
      clip-path: inset(50%); white-space: nowrap; }

    .pn__bar { display: flex; align-items: center; flex-wrap: wrap; gap: var(--tm-space-30) var(--tm-space-40);
      padding: 0 var(--tm-space-40); border-radius: var(--mat-sys-corner-medium);
      background: var(--mat-sys-surface-container-low); box-shadow: var(--mat-sys-level1); }
    .pn__steps { flex: 1 1 auto; min-width: 0; padding: 0; list-style: none; }
    .pn__step-cell { min-width: 0; border-bottom: var(--tm-border-emphasis) solid transparent; }
    .pn__step-cell--current { border-bottom-color: var(--mat-sys-primary); }
    .pn__step { display: flex; align-items: center; gap: var(--tm-space-30); padding: var(--tm-space-30) var(--tm-space-30);
      color: var(--mat-sys-on-surface); text-decoration: none; border-radius: var(--mat-sys-corner-small); }
    .pn__step:hover { background: var(--tm-hover); }
    .pn__step:focus-visible, .pn__standalone:focus-visible { outline: var(--tm-border-selected) solid var(--mat-sys-primary);
      outline-offset: calc(-1 * var(--tm-space-10)); }
    .pn__step-text { display: flex; flex-direction: column; min-width: 0; }
    .pn__step-title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .pn__sep { align-self: stretch; }
    .pn__standalone { display: flex; flex-direction: column; align-items: center; gap: var(--tm-space-10);
      padding: var(--tm-space-20) var(--tm-space-40); color: var(--mat-sys-on-surface-variant); text-decoration: none;
      border-radius: var(--mat-sys-corner-small); }
    .pn__standalone:hover { background: var(--tm-hover); }
    .pn__standalone--current { color: var(--mat-sys-primary); }
    .pn__end { display: flex; align-items: center; gap: var(--tm-space-40); margin-inline-start: auto; padding: var(--tm-space-20) 0; }

    /* The number or check circle: outlined while upcoming, filled in the primary colour when current, green when done. */
    .pn__dot { display: inline-flex; flex: none; align-items: center; justify-content: center;
      width: var(--tm-space-60); height: var(--tm-space-60); box-sizing: border-box; border-radius: 50%;
      border: var(--tm-border-selected) solid var(--mat-sys-outline); color: var(--mat-sys-on-surface-variant);
      font: var(--mat-sys-label-medium); }
    .pn__dot mat-icon { width: var(--tm-icon-sm); height: var(--tm-icon-sm); font-size: var(--tm-icon-sm); }
    .pn__dot--current { background: var(--mat-sys-primary); border-color: var(--mat-sys-primary); color: var(--mat-sys-on-primary); }
    .pn__dot--done { background: var(--tm-success); border-color: var(--tm-success); color: var(--mat-sys-surface); }

    .pn__panel { border-radius: var(--mat-sys-corner-medium); background: var(--mat-sys-surface-container-low);
      box-shadow: var(--mat-sys-level1); padding-bottom: var(--tm-space-30); }
    .pn__panel-head { display: flex; align-items: center; gap: var(--tm-space-30); padding: var(--tm-space-30) var(--tm-space-40); }
    .pn__panel-head > mat-icon { color: var(--mat-sys-primary); }
    .pn__panel-title { margin: 0; }
    .pn__panel-sub { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .pn__toggle { margin-inline-start: auto; }
    .pn__cards { padding: 0 var(--tm-space-40); }
    .pn__cards > div { min-width: 0; }
    .pn__card { height: 100%; overflow: hidden;
      --mat-list-list-item-label-text-size: var(--mat-sys-body-medium-size);
      --mat-list-list-item-leading-icon-size: var(--tm-icon);
      --mat-list-list-item-leading-space: var(--tm-space-40);
      --mat-list-list-item-trailing-space: var(--tm-space-30);
      --mat-list-list-item-leading-icon-start-space: var(--tm-space-40);
      --mat-list-list-item-leading-icon-end-space: var(--tm-space-30); }
    .pn__card--current { border-color: var(--mat-sys-primary); }
    .pn__card-head { display: flex; align-items: center; gap: var(--tm-space-30); padding: var(--tm-space-30) var(--tm-space-40);
      background: var(--mat-sys-surface-container-high); }
    .pn__card-title { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .pn__meta { display: inline-flex; align-items: center; gap: var(--tm-space-20); }
    .pn__meta mat-icon { width: var(--tm-icon); height: var(--tm-icon); font-size: var(--tm-icon); }
    .pn__warn { color: var(--tm-warning); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PhaseNavComponent {
  readonly phases = input.required<Phase[]>();
  /** The key of the page showing, or null (the page belongs to no phase). */
  readonly current = input<string | null>(null);
  /** A page outside the phases that stays one click away in the bar (disaster recovery: Plan). */
  readonly standalone = input<PhaseItem | null>(null);
  readonly label = input('Sections');
  /** localStorage key that remembers whether the quick links are collapsed. */
  readonly storageKey = input('tm-phase-nav');

  readonly id = `pn-${Math.random().toString(36).slice(2, 8)}`;
  private readonly collapsed = signal<boolean | null>(null);
  readonly open = computed(() => !(this.collapsed() ?? this.stored()));  // stored() reads current() and phases() too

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

  /**
   * Collapsed when the user chose so. Without a choice the cards are open on the first page of the view (the overview) and
   * closed elsewhere, so the work gets the room, and closed on a narrow window, where the cards would fill it.
   */
  private stored(): boolean {
    let saved: string | null = null;
    try { saved = localStorage.getItem(this.storageKey()); } catch { /* storage may be blocked */ }
    if (saved !== null) return saved === '1';
    if (typeof matchMedia === 'function' && matchMedia('(max-width: 56rem)').matches) return true;
    const first = this.phases()[0]?.items[0]?.key;
    return this.current() !== null && this.current() !== first;
  }
}
