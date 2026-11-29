import {
  ChangeDetectionStrategy, Component, computed, inject, input, output, signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSelectModule } from '@angular/material/select';
import { ApiError } from '../../../../core/api/api-error';
import { TestCase } from '../../../../core/api/api.types';
import { SecurityTest, ThreatModelApi } from '../../../../core/api/threat-model-api';
import { ConfirmService } from '../../../../core/ui/confirm';
import { fv } from '../../../../core/ui/form-events';
import { ToastService } from '../../../../core/ui/toast';
import { ExplorerStore } from '../../../explorer/state/explorer.store';

/** A model the security test can become a test case of. */
export interface ModelTarget {
  modelId: string;
  featureId: string;
  /** "Component › Feature › Model". */
  label: string;
}

/**
 * "Convert to feature test case" in the security test editor (ADR 0016,
 * 06-ui.md Security Tests). Choosing a model and confirming copies the test
 * into a test case of that model's feature, assigned to its initial state.
 */
@Component({
  selector: 'tm-convert-test',
  imports: [RouterLink, MatButtonModule, MatFormFieldModule, MatProgressSpinnerModule, MatSelectModule],
  template: `
    <section class="conv" aria-labelledby="conv-title">
      <h3 id="conv-title" class="tm-h6">Feature test case</h3>
      @if (test().convertedToTestCaseId; as tcId) {
        <p class="tm-body">
          Converted —
          <a [routerLink]="['/test-cases']" [queryParams]="{ open: tcId }">open the feature test case</a>.
          This security test is now obsolete.
        </p>
      } @else if (!targets().length) {
        <p class="tm-body-sm conv__hint">
          Add a model to a feature of this project to turn this check into a model-based test case.
        </p>
      } @else {
        <p class="tm-body-sm conv__hint">
          Copy this test into a feature test case that runs with the model-based tests and covers the
          same threats. This security test then becomes obsolete.
        </p>
        <div class="conv__row">
          <mat-form-field class="conv__select">
            <mat-label>Model</mat-label>
            <mat-select [value]="modelId() ?? ''" (selectionChange)="choose($event)">
              @for (t of targets(); track t.modelId) {
                <mat-option [value]="t.modelId">{{ t.label }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
          <button matButton="outlined" type="button" [disabled]="busy() || !modelId()" [attr.aria-busy]="busy()"
                  (click)="convert()">
            @if (busy()) { <mat-spinner diameter="18" aria-label="Converting" /> }
            Convert to feature test case
          </button>
        </div>
      }
    </section>
  `,
  styles: `
    .conv { display: flex; flex-direction: column; gap: var(--tm-space-20); }
    .conv__hint { color: var(--mat-sys-on-surface-variant); }
    .conv__row { display: flex; flex-wrap: wrap; align-items: center; gap: var(--tm-space-40); }
    .conv__select { flex: 1; min-width: var(--tm-size-160); }
    a { color: var(--mat-sys-primary); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ConvertTestComponent {
  private readonly api = inject(ThreatModelApi);
  private readonly explorer = inject(ExplorerStore);
  private readonly confirmation = inject(ConfirmService);
  private readonly toasts = inject(ToastService);

  readonly threatModelId = input.required<string>();
  readonly projectId = input.required<string | null>();
  readonly test = input.required<SecurityTest>();
  readonly converted = output<TestCase>();

  readonly modelId = signal<string | null>(null);
  readonly busy = signal(false);

  /** Models of the threat model's project. */
  readonly targets = computed<ModelTarget[]>(() =>
    this.explorer.modelPaths()
      .filter(p => p.projectId === this.projectId())
      .map(p => ({
        modelId: p.model.id,
        featureId: p.featureId,
        label: `${p.componentName} › ${p.featureName} › ${p.model.name}`,
      })));

  choose(e: unknown): void {
    const id = fv.str(e);
    this.modelId.set(this.targets().some(t => t.modelId === id) ? id : null);
  }

  async convert(): Promise<void> {
    const target = this.targets().find(t => t.modelId === this.modelId());
    if (!target || !(await this.confirm(target))) return;
    this.busy.set(true);
    try {
      const tc = await this.api.convertTest(
        this.threatModelId(), this.test().id, target.featureId, target.modelId);
      this.toasts.show({
        type: 'success',
        message: `${this.test().displayId} is now the test case "${tc.name}".`,
      });
      this.converted.emit(tc);
    } catch (e) {
      this.toasts.show({
        type: 'error',
        message: e instanceof ApiError ? e.message : 'The security test could not be converted.',
      });
    } finally {
      this.busy.set(false);
    }
  }

  private confirm(target: ModelTarget): Promise<boolean> {
    return this.confirmation.ask(
      'Convert to feature test case?',
      `${this.test().displayId} becomes a test case of ${target.label}, assigned to its initial `
        + 'state and covering the same threats. The security test is then obsolete.',
      'Convert',
    );
  }
}
