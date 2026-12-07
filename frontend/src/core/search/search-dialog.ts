import {
  ChangeDetectionStrategy, Component, computed, effect, ElementRef, inject, signal, viewChild,
} from '@angular/core';
import { MatChipsModule } from '@angular/material/chips';
import { MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { fv } from '../ui/form-events';
import {
  highlight, Hit, kindInfo, KINDS, Kind, KindInfo, parseQuery, rank, scopeCompletions, SearchItem,
} from './search-engine';
import { SearchIndex } from './search-index';

/** Results shown per kind when no kind is chosen; a chosen kind shows many. */
const PER_KIND = 5;
const SCOPED_LIMIT = 60;
const RECENT_SHOWN = 6;
const CASE_SEARCH_DELAY_MS = 250;

interface Group { info: KindInfo | null; title: string; hits: (Hit & { n: number })[] }

/**
 * The global search (⌘K / Ctrl+K). One field finds pages, projects, components, features, models, threat
 * models, disaster recovery pages and test cases. `testcase: login` limits it to one kind; typing a plain word
 * proposes the kinds that have matches, and a started kind word ("te") proposes its completion.
 */
@Component({
  selector: 'tm-search-dialog',
  imports: [MatChipsModule, MatFormFieldModule, MatIconModule, MatInputModule, MatProgressSpinnerModule],
  template: `
    <div class="sd" role="search">
      <mat-form-field class="sd__field" subscriptSizing="dynamic">
        <mat-label>Search</mat-label>
        <mat-icon matPrefix aria-hidden="true">search</mat-icon>
        <input #box matInput type="text" autocomplete="off" spellcheck="false"
               role="combobox" aria-autocomplete="list" aria-controls="sd-list" aria-expanded="true"
               [attr.aria-activedescendant]="active() >= 0 ? 'sd-opt-' + active() : null"
               placeholder="Pages, projects, models, test cases… try testcase: login"
               [value]="query()" (input)="onInput(fv.str($event))" (keydown)="onKey($event)">
      </mat-form-field>

      @if (parsed().scope; as scope) {
        <mat-chip-set class="sd__scope" aria-label="Searching in">
          <mat-chip (removed)="clearScope()" [attr.aria-label]="'Searching in ' + info(scope).plural">
            <mat-icon matChipAvatar aria-hidden="true">{{ info(scope).icon }}</mat-icon>
            {{ info(scope).plural }}
            <button matChipRemove type="button" aria-label="Search everywhere"><mat-icon>cancel</mat-icon></button>
          </mat-chip>
        </mat-chip-set>
      } @else if (proposals().length) {
        <div class="sd__propose">
          <span class="tm-body-sm sd__label" id="sd-propose">Search in</span>
          <mat-chip-set aria-labelledby="sd-propose">
            @for (p of proposals(); track p.info.kind) {
              <mat-chip (click)="applyScope(p.info)" (keydown.enter)="applyScope(p.info)" tabindex="0" role="button"
                        [attr.aria-label]="p.info.plural + (p.count !== null ? ', ' + p.count + ' matches' : '')"
                        [title]="p.info.hint">
                <mat-icon matChipAvatar aria-hidden="true">{{ p.info.icon }}</mat-icon>
                {{ p.info.aliases[0] }}:@if (p.count !== null) { <span class="sd__count"> {{ p.count }}</span> }
              </mat-chip>
            }
          </mat-chip-set>
        </div>
      }

      @if (needsCases() && index.testCaseState() === 'loading') {
        <p class="tm-body-sm sd__status" role="status">
          <mat-spinner diameter="14" aria-hidden="true" /> Loading test cases…
        </p>
      } @else if (needsCases() && index.testCaseState() === 'error') {
        <p class="tm-body-sm sd__status" role="status">
          <mat-icon aria-hidden="true">warning</mat-icon> Some test cases could not be loaded, so they may be missing.
        </p>
      }

      <ul id="sd-list" class="sd__list" role="listbox" aria-label="Results">
        @for (g of groups(); track g.title) {
          <li role="presentation" class="sd__group">
            <span class="tm-body-sm-sbold sd__group-title" role="presentation">{{ g.title }}</span>
            <ul role="group" [attr.aria-label]="g.title">
              @for (h of g.hits; track h.item.id) {
                <li role="option" class="sd__opt" [id]="'sd-opt-' + h.n" [attr.aria-selected]="active() === h.n"
                    [class.sd__opt--active]="active() === h.n"
                    tabindex="-1" (mousemove)="active.set(h.n)" (click)="pick(h)" (keydown.enter)="pick(h)">
                  <mat-icon class="sd__icon" aria-hidden="true">{{ info(h.item.kind).icon }}</mat-icon>
                  <span class="sd__text">
                    <!-- No whitespace between the parts: a space would split the word that is highlighted. -->
                    <span class="tm-body">@for (p of parts(h.item.title, h.titleRanges); track $index) {@if (p.hit) {<mark>{{ p.text }}</mark>} @else {<ng-container>{{ p.text }}</ng-container>}}</span>
                    @if (h.item.path) {
                      <span class="tm-body-sm sd__path">@for (p of parts(h.item.path, h.pathRanges); track $index) {@if (p.hit) {<mark>{{ p.text }}</mark>} @else {<ng-container>{{ p.text }}</ng-container>}}</span>
                    }
                  </span>
                  <span class="tm-body-sm sd__kind">{{ info(h.item.kind).label }}</span>
                </li>
              }
            </ul>
          </li>
        }
      </ul>

      @if (!total()) {
        <p class="tm-body sd__empty" role="status">
          @if (hasText()) {
            Nothing found for “{{ parsed().text.trim() }}”@if (parsed().scope) { in {{ info(parsed().scope!).plural.toLowerCase() }} }.
            Check the spelling, use fewer words, or remove the kind to search everywhere.
          } @else {
            Start typing. Pick a kind to search only there.
          }
        </p>
      }

      <p class="tm-body-sm sd__keys" aria-hidden="true">
        <kbd>↑</kbd><kbd>↓</kbd> move · <kbd>Enter</kbd> open · <kbd>Tab</kbd> complete the kind · <kbd>Esc</kbd> close
      </p>
    </div>
  `,
  styles: `
    :host { display: block; }
    .sd { display: flex; flex-direction: column; gap: var(--tm-space-30); padding: var(--tm-space-40); }
    .sd__field { width: 100%; }
    .sd__propose { display: flex; align-items: center; gap: var(--tm-space-30); flex-wrap: wrap; }
    .sd__label { color: var(--mat-sys-on-surface-variant); }
    .sd__count { font-variant-numeric: tabular-nums; color: var(--mat-sys-on-surface-variant); }
    .sd__status { display: flex; align-items: center; gap: var(--tm-space-20); margin: 0;
      color: var(--mat-sys-on-surface-variant); }
    .sd__list, .sd__list ul { list-style: none; margin: 0; padding: 0; }
    .sd__list { max-height: 55vh; overflow-y: auto; }
    .sd__group { margin-bottom: var(--tm-space-20); }
    .sd__group-title { display: block; padding: var(--tm-space-20) var(--tm-space-30);
      color: var(--mat-sys-on-surface-variant); }
    .sd__opt { display: flex; align-items: center; gap: var(--tm-space-40); cursor: pointer;
      padding: var(--tm-space-20) var(--tm-space-30); border-radius: var(--mat-sys-corner-small); }
    .sd__opt--active { background: var(--mat-sys-secondary-container); color: var(--mat-sys-on-secondary-container); }
    .sd__icon { flex: none; color: var(--mat-sys-on-surface-variant); }
    .sd__text { display: flex; flex-direction: column; min-width: 0; flex: 1; }
    .sd__text > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .sd__path, .sd__kind { color: var(--mat-sys-on-surface-variant); }
    .sd__kind { flex: none; }
    mark { background: transparent; color: inherit; font-weight: 700; text-decoration: underline;
      text-decoration-color: var(--mat-sys-primary); text-underline-offset: var(--tm-space-10); }
    .sd__empty { margin: 0; padding: var(--tm-space-40) var(--tm-space-30); color: var(--mat-sys-on-surface-variant); }
    .sd__keys { margin: 0; color: var(--mat-sys-on-surface-variant); }
    kbd { font: var(--tm-code-sm); padding: 0 var(--tm-space-20); margin-inline-end: var(--tm-space-10);
      border: var(--tm-border-default) solid var(--mat-sys-outline-variant); border-radius: var(--mat-sys-corner-extra-small); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SearchDialogComponent {
  readonly index = inject(SearchIndex);
  private readonly ref = inject(MatDialogRef<SearchDialogComponent>);
  private readonly box = viewChild.required<ElementRef<HTMLInputElement>>('box');
  readonly fv = fv;
  readonly info = kindInfo;
  readonly parts = highlight;

  readonly query = signal('');
  readonly active = signal(0);
  readonly parsed = computed(() => parseQuery(this.query()));
  readonly hasText = computed(() => this.parsed().text.trim().length > 0);
  /** Test cases come from the server, so they are only needed when they could be in the result. */
  readonly needsCases = computed(() => !this.parsed().scope || this.parsed().scope === 'testcase');

  private caseTimer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    // Test cases are searched on the server once typing pauses (ADR 0069).
    effect(() => {
      const text = this.needsCases() ? this.parsed().text : '';
      clearTimeout(this.caseTimer);
      this.caseTimer = setTimeout(() => void this.index.searchTestCases(text), CASE_SEARCH_DELAY_MS);
    });
  }

  /** Hits of every kind for the text, ignoring the kind scope: they give the counts of the proposals. */
  private readonly allHits = computed<Hit[]>(() => {
    const text = this.parsed().text;
    return rank(this.index.items(), text, { recent: this.index.recent(), limit: 10_000 });
  });

  /** The kinds to propose: those with matches for the text, or the completions of a started kind word. */
  readonly proposals = computed<{ info: KindInfo; count: number | null }[]>(() => {
    if (this.parsed().scope) return [];
    const raw = this.query();
    if (!this.hasText()) return KINDS.slice(0, 6).map(info => ({ info, count: null }));
    const started = scopeCompletions(raw).map(info => ({ info, count: null as number | null }));
    const counts = new Map<Kind, number>();
    for (const h of this.allHits()) counts.set(h.item.kind, (counts.get(h.item.kind) ?? 0) + 1);
    const byCount = KINDS.filter(k => counts.has(k.kind)).map(info => ({ info, count: counts.get(info.kind)! }))
      .sort((a, b) => b.count - a.count);
    const seen = new Set(started.map(s => s.info.kind));
    return [...started, ...byCount.filter(c => !seen.has(c.info.kind))].slice(0, 6);
  });

  readonly groups = computed<Group[]>(() => {
    const { scope } = this.parsed();
    let hits = this.allHits();
    if (!this.hasText()) {
      // Nothing typed: what was opened last, or the pages.
      const recent = this.index.recent();
      hits = rank(this.index.items(), '', { recent }).slice(0, RECENT_SHOWN);
      const out: Group[] = [];
      if (hits.length) out.push({ info: null, title: 'Recent', hits: [] });
      let n = 0;
      if (out.length) out[0].hits = hits.filter(h => !scope || h.item.kind === scope).map(h => ({ ...h, n: n++ }));
      const pages = this.index.items().filter(i => i.kind === 'page' && !recent.includes(i.id))
        .filter(i => !scope || i.kind === scope)
        .map(item => ({ item, score: 0, titleRanges: [], pathRanges: [] }) as Hit);
      if (pages.length && !scope) out.push({ info: kindInfo('page'), title: 'Go to', hits: pages.map(h => ({ ...h, n: n++ })) });
      if (scope) {
        const all = this.index.items().filter(i => i.kind === scope).slice(0, SCOPED_LIMIT)
          .map(item => ({ item, score: 0, titleRanges: [], pathRanges: [] }) as Hit);
        return all.length ? [{ info: kindInfo(scope), title: kindInfo(scope).plural, hits: all.map((h, i) => ({ ...h, n: i })) }] : [];
      }
      return out.filter(g => g.hits.length);
    }
    if (scope) hits = hits.filter(h => h.item.kind === scope).slice(0, SCOPED_LIMIT);
    const byKind = new Map<Kind, Hit[]>();
    for (const h of hits) byKind.set(h.item.kind, [...(byKind.get(h.item.kind) ?? []), h]);
    let n = 0;
    return [...byKind.entries()]
      .sort((a, b) => b[1][0].score - a[1][0].score)
      .map(([kind, list]) => ({
        info: kindInfo(kind), title: kindInfo(kind).plural,
        hits: list.slice(0, scope ? SCOPED_LIMIT : PER_KIND).map(h => ({ ...h, n: n++ })),
      }));
  });

  readonly total = computed(() => this.groups().reduce((s, g) => s + g.hits.length, 0));

  private flat(): SearchItem[] { return this.groups().flatMap(g => g.hits.map(h => h.item)); }

  onInput(value: string): void {
    this.query.set(value);
    this.active.set(0);
  }

  applyScope(info: KindInfo): void {
    this.query.set(`${info.aliases[0]}: ${this.parsed().text.trim()}`.trimEnd() + (this.hasText() ? '' : ' '));
    this.active.set(0);
    this.box().nativeElement.focus();
  }

  clearScope(): void {
    this.query.set(this.parsed().text.trimStart());
    this.active.set(0);
    this.box().nativeElement.focus();
  }

  onKey(e: KeyboardEvent): void {
    const n = this.total();
    if (e.key === 'ArrowDown' && n) {
      e.preventDefault();
      this.active.set((this.active() + 1) % n);
      this.scrollActive();
    } else if (e.key === 'ArrowUp' && n) {
      e.preventDefault();
      this.active.set((this.active() - 1 + n) % n);
      this.scrollActive();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const hit = this.groups().flatMap(g => g.hits).find(h => h.n === this.active());
      if (hit) this.pick(hit);
    } else if (e.key === 'Tab' && !e.shiftKey && !this.parsed().scope) {
      const first = this.proposals()[0];
      if (first && this.query().trim()) {
        e.preventDefault();
        this.applyScope(first.info);
      }
    } else if (e.key === 'Backspace' && this.parsed().scope && !this.hasText()
        && this.box().nativeElement.selectionStart === this.box().nativeElement.value.length) {
      // Backspace over an empty scope removes the scope word, as over a chip.
      e.preventDefault();
      this.clearScope();
    }
  }

  private scrollActive(): void {
    queueMicrotask(() => document.getElementById(`sd-opt-${this.active()}`)?.scrollIntoView({ block: 'nearest' }));
  }

  pick(hit: Hit): void {
    this.index.remember(hit.item.id);
    this.ref.close();
    hit.item.go();
  }
}
