import {
  ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSelectModule } from '@angular/material/select';
import { ApiError } from '../../core/api/api-error';
import { OrgApi } from '../../core/api/org-api';
import { EmptyStateComponent } from '../../shared/components/empty-state/empty-state';
import { KpiComponent } from '../../shared/components/kpi/kpi';
import { MessageBarComponent } from '../../shared/components/message-bar/message-bar';
import { PageHeaderComponent } from '../../shared/components/page-header/page-header';
import { StatusPillComponent } from '../../shared/components/status-pill/status-pill';
import { ProjectScope } from '../../core/layout/project-scope';
import { ExplorerStore } from '../explorer/state/explorer.store';
import {
  byFeature, Count, level, LEVEL_ICON, LEVEL_LABEL, LEVEL_VARIANT, ModelRow, modelRows, percent, totals,
  withCoverage,
} from './coverage-view';

/**
 * Coverage of a project's models by their assigned test cases, per feature
 * (06-ui.md: Coverage dashboard). Each model's coverage comes from
 * `GET /models/{id}/coverage`; there is no project-wide endpoint.
 */
@Component({
  selector: 'tm-coverage-dashboard',
  imports: [
    RouterLink, MatFormFieldModule, MatProgressBarModule, MatProgressSpinnerModule, MatSelectModule,
    EmptyStateComponent, KpiComponent, MessageBarComponent, PageHeaderComponent, StatusPillComponent,
  ],
  templateUrl: './coverage-dashboard.html',
  styleUrl: './coverage-dashboard.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CoverageDashboardComponent {
  private readonly explorer = inject(ExplorerStore);
  private readonly api = inject(OrgApi);

  readonly projects = this.explorer.projects;
  private readonly scope = inject(ProjectScope);
  /** The project chosen in the left drawer; the first one while none is (or the chosen one was deleted). */
  readonly projectId = computed<string | null>(() => {
    const id = this.scope.projectId();
    const projects = this.projects();
    return projects.some(p => p.id === id) ? id : (projects[0]?.id ?? null);
  });
  readonly projectName = computed(() => this.projects().find(p => p.id === this.projectId())?.name ?? '');
  readonly rows = signal<ModelRow[]>([]);
  readonly loading = signal(false);
  private requests = 0;

  readonly groups = computed(() => byFeature(this.rows()));
  readonly totals = computed(() => totals(this.rows()));
  readonly statePct = computed(() => percent(this.totals().states));
  readonly transitionPct = computed(() => percent(this.totals().transitions));

  readonly label = LEVEL_LABEL;
  readonly variant = LEVEL_VARIANT;
  readonly icon = LEVEL_ICON;

  constructor() {
    // Reload when the project, or the models in its tree, change.
    effect(() => {
      const project = this.projects().find(p => p.id === this.projectId());
      const rows = modelRows(project);
      untracked(() => void this.load(rows));
    });
  }

  /** From the project select's `selectionChange`, or a plain id. */
  setProject(value: unknown): void {
    const id = typeof value === 'string' ? value : (value as { value?: string })?.value;
    if (id && this.projects().some(p => p.id === id)) this.scope.projectId.set(id);
  }

  private async load(rows: ModelRow[]): Promise<void> {
    const request = ++this.requests;
    this.rows.set(rows);
    if (rows.length === 0) {
      this.loading.set(false);
      return;
    }
    this.loading.set(true);
    const loaded = await Promise.all(rows.map(async r => {
      try {
        return withCoverage(r, await this.api.modelCoverage(r.modelId));
      } catch (e) {
        return { ...r, error: e instanceof ApiError ? e.message : 'Coverage could not be loaded.' };
      }
    }));
    if (request !== this.requests) return;
    this.rows.set(loaded);
    this.loading.set(false);
  }

  pct(c: Count): number {
    return percent(c);
  }

  levelOf(r: ModelRow) {
    return r.states && r.transitions ? level(r.states, r.transitions) : null;
  }

  /** Progress status for a count: complete is success, anything else is partial. */
  status(c: Count): 'success' | 'warning' | 'base' {
    if (c.total === 0) return 'base';
    if (c.covered === c.total) return 'success';
    return c.covered === 0 ? 'base' : 'warning';
  }

  /** KPI state for a percentage, matching the status families above. */
  kpiState(p: number, total: number): 'success' | 'warning' | 'neutral' {
    if (total === 0 || p === 0) return 'neutral';
    return p === 100 ? 'success' : 'warning';
  }

  uncovered(r: ModelRow): string {
    if (!r.states || !r.transitions) return '';
    const s = r.states.total - r.states.covered;
    const t = r.transitions.total - r.transitions.covered;
    const parts = [];
    if (s) parts.push(`${s} ${s === 1 ? 'state' : 'states'}`);
    if (t) parts.push(`${t} ${t === 1 ? 'transition' : 'transitions'}`);
    return parts.length ? `${parts.join(', ')} uncovered` : 'Nothing uncovered';
  }
}
