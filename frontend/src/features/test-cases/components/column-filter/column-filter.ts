import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { LowerCasePipe } from '@angular/common';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatMenuModule } from '@angular/material/menu';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import type { TestValue } from '../../../../core/api/org-api';
import { fv } from '../../../../core/ui/form-events';

/** Reads the values of the column with their counts, under the filters of the other columns. */
export type FacetLoader = () => Promise<TestValue[]>;

/**
 * An Excel-style column filter (ADR 0070): a button that opens a list of the column's values with their
 * counts, a search box and a checkbox per value. Every value is ticked until the filter narrows it; ticking
 * and unticking applies at once. An empty `selected` means every value.
 */
@Component({
  selector: 'tm-column-filter',
  imports: [
    MatButtonModule, MatCheckboxModule, MatFormFieldModule, MatIconModule, MatInputModule, MatMenuModule,
    MatProgressSpinnerModule, LowerCasePipe,
  ],
  template: `
    <button matButton="outlined" type="button" class="cf__trigger" [matMenuTriggerFor]="menu"
            [attr.aria-label]="ariaLabel()" (menuOpened)="open()">
      <mat-icon>{{ selected().length ? 'filter_alt' : 'filter_list' }}</mat-icon>
      {{ title() }}@if (selected().length) { <span class="tm-body-sm"> ({{ selected().length }})</span> }
    </button>
    <mat-menu #menu="matMenu" class="cf__menu">
      <!-- Clicks and keys inside stay inside: they must not close the menu or move its focus. -->
      <div class="cf" role="group" [attr.aria-label]="title() + ' filter'"
           (click)="$event.stopPropagation()" (keydown)="$event.stopPropagation()">
        <mat-form-field class="cf__search">
          <mat-label>Search {{ title() | lowercase }}</mat-label>
          <mat-icon matPrefix aria-hidden="true">search</mat-icon>
          <input matInput [value]="search()" (input)="search.set(fv.str($event))">
        </mat-form-field>
        <div class="cf__actions">
          <button matButton type="button" (click)="selectAll()">Select all</button>
          <span class="tm-body-sm cf__sum">{{ values().length }} values</span>
        </div>
        @if (loading()) {
          <p class="tm-body-sm cf__status" role="status">
            <mat-spinner diameter="14" aria-hidden="true" /> Loading values…
          </p>
        } @else if (failed()) {
          <p class="tm-body-sm cf__status" role="alert">
            <mat-icon aria-hidden="true">warning</mat-icon> The values could not be loaded.
            <button matButton type="button" (click)="open()">Retry</button>
          </p>
        } @else {
          <ul class="cf__list" role="group" [attr.aria-label]="title() + ' values'">
            @for (v of shown(); track v.key) {
              <li>
                <mat-checkbox [checked]="isTicked(v.key)" (change)="toggle(v.key)">
                  <span class="cf__label">{{ v.label }}</span>
                  <span class="tm-body-sm cf__count">{{ v.count }}</span>
                </mat-checkbox>
              </li>
            } @empty {
              <li class="tm-body-sm cf__none">No values match.</li>
            }
          </ul>
        }
      </div>
    </mat-menu>
  `,
  styles: `
    .cf { display: flex; flex-direction: column; gap: var(--tm-space-30); padding: var(--tm-space-40); min-width: var(--tm-size-180); }
    .cf__search { width: 100%; }
    .cf__actions { display: flex; align-items: center; justify-content: space-between; }
    .cf__sum { color: var(--mat-sys-on-surface-variant); }
    .cf__list { list-style: none; margin: 0; padding: 0; max-height: 16rem; overflow-y: auto; }
    .cf__label { margin-right: var(--tm-space-30); }
    .cf__count { color: var(--mat-sys-on-surface-variant); }
    .cf__status { display: flex; align-items: center; gap: var(--tm-space-30); margin: 0; }
    .cf__none { color: var(--mat-sys-on-surface-variant); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ColumnFilterComponent {
  protected readonly fv = fv;
  readonly title = input.required<string>();
  /** The ticked values; empty means every value. */
  readonly selected = input.required<string[]>();
  readonly load = input.required<FacetLoader>();
  readonly selectedChange = output<string[]>();

  protected readonly values = signal<TestValue[]>([]);
  protected readonly loading = signal(false);
  protected readonly failed = signal(false);
  protected readonly search = signal('');

  protected readonly shown = computed(() => {
    const q = this.search().trim().toLowerCase();
    return q ? this.values().filter(v => v.label.toLowerCase().includes(q)) : this.values();
  });

  protected readonly ariaLabel = computed(() => {
    const n = this.selected().length;
    return n ? `${this.title()}, ${n} value${n === 1 ? '' : 's'} selected` : `${this.title()}, all values`;
  });

  protected async open(): Promise<void> {
    this.loading.set(true);
    this.failed.set(false);
    this.search.set('');
    try {
      this.values.set(await this.load()());
    } catch {
      this.failed.set(true);
    } finally {
      this.loading.set(false);
    }
  }

  protected isTicked(key: string): boolean {
    const s = this.selected();
    return s.length === 0 || s.includes(key);
  }

  /** Unticking from "all" keeps every other value; ticking everything again is "all". */
  protected toggle(key: string): void {
    const all = this.values().map(v => v.key);
    const now = this.selected().length ? this.selected() : all;
    const next = now.includes(key) ? now.filter(k => k !== key) : [...now, key];
    // Nothing ticked would show nothing: the filter stays on the one value that was last ticked.
    if (next.length === 0) return;
    this.selectedChange.emit(next.length === all.length ? [] : next);
  }

  protected selectAll(): void {
    this.selectedChange.emit([]);
  }
}
