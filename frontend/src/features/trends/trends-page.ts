import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSelectModule } from '@angular/material/select';
import { ApiError } from '../../core/api/api-error';
import { OrgApi, TestResultTrends } from '../../core/api/org-api';
import { ProjectScope } from '../../core/layout/project-scope';
import { EmptyStateComponent } from '../../shared/components/empty-state/empty-state';
import { KpiComponent } from '../../shared/components/kpi/kpi';
import { MessageBarComponent } from '../../shared/components/message-bar/message-bar';
import { PageHeaderComponent } from '../../shared/components/page-header/page-header';
import { ExplorerStore } from '../explorer/state/explorer.store';
import { lastOf, meanPassRate, modelSeries, passRateDelta, percentOf } from './trends-view';

/** How many of the newest runs can be chosen. */
export const RUN_WINDOWS = [10, 30, 100] as const;

/**
 * Trends of a project's imported test results: pass rate per run, flaky tests and the passing share of each model's
 * test cases (ADR 0073). Computed by `GET /projects/{id}/test-results/trends`; nothing is stored for it.
 */
@Component({
  selector: 'tm-trends-page',
  imports: [
    DatePipe, RouterLink, MatFormFieldModule, MatIconModule, MatProgressBarModule, MatProgressSpinnerModule,
    MatSelectModule, EmptyStateComponent, KpiComponent, MessageBarComponent, PageHeaderComponent,
  ],
  templateUrl: './trends-page.html',
  styleUrl: './trends-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TrendsPageComponent {
  private readonly explorer = inject(ExplorerStore);
  private readonly api = inject(OrgApi);
  private readonly scope = inject(ProjectScope);

  readonly projects = this.explorer.projects;
  readonly windows = RUN_WINDOWS;
  readonly projectId = computed<string | null>(() => {
    const id = this.scope.projectId();
    const projects = this.projects();
    return projects.some(p => p.id === id) ? id : (projects[0]?.id ?? null);
  });
  readonly runCount = signal<number>(30);
  readonly data = signal<TestResultTrends | null>(null);
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);
  private requests = 0;

  readonly runs = computed(() => this.data()?.runs ?? []);
  /** Newest first, as people read a list of runs. */
  readonly runsNewestFirst = computed(() => [...this.runs()].reverse());
  readonly latest = computed(() => percentOf(this.runs().at(-1)?.passRate));
  readonly mean = computed(() => meanPassRate(this.runs()));
  readonly delta = computed(() => passRateDelta(this.runs()));
  readonly flaky = computed(() => this.data()?.flaky ?? []);
  readonly modelRows = computed(() => {
    const d = this.data();
    if (!d) return [];
    return d.models.map(m => {
      const series = modelSeries(m, d.runs);
      return { model: m, series, latest: lastOf(series) };
    });
  });

  constructor() {
    effect(() => {
      const id = this.projectId();
      const runs = this.runCount();
      untracked(() => void this.load(id, runs));
    });
  }

  setProject(value: unknown): void {
    const id = typeof value === 'string' ? value : (value as { value?: string })?.value;
    if (id && this.projects().some(p => p.id === id)) this.scope.projectId.set(id);
  }

  setRuns(value: unknown): void {
    const n = Number(typeof value === 'object' ? (value as { value?: unknown })?.value : value);
    if ((RUN_WINDOWS as readonly number[]).includes(n)) this.runCount.set(n);
  }

  protected percent = percentOf;

  private async load(projectId: string | null, runs: number): Promise<void> {
    const request = ++this.requests;
    if (!projectId) { this.data.set(null); return; }
    this.loading.set(true);
    this.error.set(null);
    try {
      const data = await this.api.resultTrends(projectId, runs);
      if (request === this.requests) this.data.set(data);
    } catch (e) {
      if (request !== this.requests) return;
      this.data.set(null);
      this.error.set(e instanceof ApiError ? e.message : 'The trends could not be loaded. Try again.');
    } finally {
      if (request === this.requests) this.loading.set(false);
    }
  }
}
