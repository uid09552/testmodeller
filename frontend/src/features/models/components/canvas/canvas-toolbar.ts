import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { IxModule } from '@siemens/ix-angular';
import { CoverageView, ModelEditorStore, StateKind, coverageLabel } from '../../state/model-editor.store';
import { CANVAS_ICONS } from './canvas-icons';
import type { CanvasTool } from './canvas-types';

/**
 * The toolbar above the drawing: model name, add state, history, view, helpers,
 * tool, tidy, the coverage overlay and the validation badge.
 *
 * The view (zoom, pan) and the open overlays belong to the canvas; the toolbar
 * shows them and reports what was pressed. The coverage overlay and the model
 * name live in the store, so it handles those itself.
 */
@Component({
  selector: 'tm-canvas-toolbar',
  imports: [IxModule],
  templateUrl: './canvas-toolbar.html',
  styleUrl: './canvas-toolbar.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CanvasToolbarComponent {
  readonly store = inject(ModelEditorStore);
  readonly icons = CANVAS_ICONS;

  /** Present mode: the name cannot be edited. */
  readonly readonly = input(false);
  readonly zoom = input.required<number>();
  readonly tool = input.required<CanvasTool>();
  readonly searchOpen = input(false);
  readonly snapOn = input(false);
  readonly minimapOn = input(false);
  readonly helpOpen = input(false);

  readonly addState = output<StateKind>();
  readonly zoomIn = output<void>();
  readonly zoomOut = output<void>();
  readonly centre = output<void>();
  readonly resetView = output<void>();
  readonly zoomToFit = output<void>();
  readonly zoomToSelection = output<void>();
  readonly openSearch = output<void>();
  readonly toggleSnap = output<void>();
  readonly toggleMinimap = output<void>();
  readonly toggleHelp = output<void>();
  readonly toolChange = output<CanvasTool>();
  readonly tidy = output<void>();

  /** The text of an iX field after `ixChange` (committed on leaving it). */
  fieldValue(e: Event): string { return String((e.target as { value?: string | null }).value ?? ''); }
  /** The value of an iX `valueChange` event. */
  fieldPick(e: Event): string {
    const v = (e as CustomEvent<string | string[] | null>).detail;
    return String((Array.isArray(v) ? v[0] : v) ?? '');
  }

  // ── Coverage overlay ──────────────────────────────────────────────────
  /** e.g. "3/5 states, 4/7 transitions (as of last save)". */
  readonly coverageSummary = computed(() => {
    const parts: string[] = [];
    // "passing" only once the model has results; before that it would always be 0.
    const passing = (c: { passing?: number }) =>
      this.store.hasResults() && c.passing !== undefined ? ` (${c.passing} passing)` : '';
    if (this.store.showStateGaps()) {
      const sc = this.store.stateCoverage();
      parts.push(`${coverageLabel(sc)} states${passing(sc)}`);
    }
    if (this.store.showTransitionGaps()) {
      const tc = this.store.transitionCoverage();
      parts.push(!tc ? 'transitions unavailable until saved'
        : `${coverageLabel(tc)} transitions${passing(tc)}${this.store.transitionCoverageStale() ? ' (as of last save)' : ''}`);
    }
    return parts.join(', ');
  });
  /** The dimension the toggle turns back on. */
  private readonly lastCoverageView = signal<Exclude<CoverageView, 'off'>>('both');

  toggleCoverage(): void {
    const cur = this.store.coverageView();
    this.store.coverageView.set(cur === 'off' ? this.lastCoverageView() : 'off');
  }

  setCoverageView(view: string): void {
    if (view !== 'states' && view !== 'transitions' && view !== 'both') return;
    this.lastCoverageView.set(view);
    this.store.coverageView.set(view);
  }
}
