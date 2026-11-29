import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { fv } from '../../../../core/ui/form-events';
import { StatusPillComponent } from '../../../../shared/components/status-pill/status-pill';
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
  imports: [MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule, MatSelectModule, StatusPillComponent],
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

  readonly fv = fv;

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
