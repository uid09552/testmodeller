import {
  ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatRadioModule } from '@angular/material/radio';
import { MatSelectModule } from '@angular/material/select';
import { MatTabsModule } from '@angular/material/tabs';
import { fv } from '../../../core/ui/form-events';
import { EmptyStateComponent } from '../../../shared/components/empty-state/empty-state';
import { KpiComponent } from '../../../shared/components/kpi/kpi';
import { MessageBarComponent } from '../../../shared/components/message-bar/message-bar';
import { PageHeaderComponent } from '../../../shared/components/page-header/page-header';
import { StatusPillComponent } from '../../../shared/components/status-pill/status-pill';
import { ApiError } from '../../../core/api/api-error';
import {
  Traceability, TraceabilityApi, TraceGap, TraceItem, TraceTestCase,
} from '../../../core/api/traceability-api';
import { ProjectScope } from '../../../core/layout/project-scope';
import { ExplorerStore } from '../../explorer/state/explorer.store';
import { linkLabel, resultLabel, safeExternalUrl } from '../../models/state/model-editor.store';
import {
  coversNoElement, searchTrace, tagsByTestCase, toCsv, toRows, TraceNames,
} from '../state/traceability-view';

type View = 'matrix' | 'gaps';

/** What each gap means, for the gap filter, the gaps tab and the row flags. */
const GAPS: { value: TraceGap; label: string; hint: string }[] = [
  { value: 'untraced',      label: 'No backlog item',
    hint: 'Test cases that link no backlog item' },
  { value: 'unimplemented', label: 'No implementation',
    hint: 'Test cases of a backlog item that have no implementation link' },
  { value: 'no-elements',   label: 'No model element',
    hint: 'Backlog items none of whose test cases is assigned to a state or transition' },
];

const EMPTY: Traceability = {
  items: [], untraced: [],
  summary: { backlogItems: 0, testCases: 0, untraced: 0, unimplemented: 0, noElements: 0 },
};

@Component({
  selector: 'tm-traceability-page',
  imports: [
    NgTemplateOutlet, RouterLink, MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule,
    MatProgressSpinnerModule, MatRadioModule, MatSelectModule, MatTabsModule,
    EmptyStateComponent, KpiComponent, MessageBarComponent, PageHeaderComponent, StatusPillComponent,
  ],
  templateUrl: './traceability-page.html',
  styleUrl: './traceability-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TraceabilityPageComponent {
  private readonly explorer = inject(ExplorerStore);
  private readonly api = inject(TraceabilityApi);

  protected readonly fv = fv;
  readonly gaps = GAPS;
  readonly projects = this.explorer.projects;

  readonly view = signal<View>('matrix');
  private readonly scope = inject(ProjectScope);
  /** The project chosen in the left drawer; the first one while none is (or the chosen one was deleted). */
  readonly projectId = computed<string | null>(() => {
    const id = this.scope.projectId();
    const projects = this.projects();
    return projects.some(p => p.id === id) ? id : (projects[0]?.id ?? null);
  });
  readonly componentId = signal('');
  readonly featureId = signal('');
  readonly gap = signal<TraceGap | null>(null);
  readonly search = signal('');

  readonly trace = signal<Traceability>(EMPTY);
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);
  private requests = 0;

  readonly components = computed(() =>
    this.projects().find(p => p.id === this.projectId())?.components ?? []);
  readonly features = computed(() =>
    this.components().find(c => c.id === this.componentId())?.features ?? []);

  private readonly componentNames = computed(() => new Map(
    this.projects().flatMap(p => p.components).map(c => [c.id, c.name] as const)));
  private readonly featureNames = computed(() => new Map(
    this.projects().flatMap(p => p.components).flatMap(c => c.features)
      .map(f => [f.id, f.name] as const)));

  /** Component and feature names for the trace's ids; an unknown id shows as itself. */
  readonly names = computed<TraceNames>(() => {
    const components = this.componentNames();
    const features = this.featureNames();
    return {
      component: id => components.get(id) ?? id,
      feature: id => features.get(id) ?? id,
    };
  });

  /** The trace with the search applied (the gap is applied by the server). */
  readonly shown = computed(() =>
    searchTrace(this.trace().items, this.trace().untraced, this.search()));
  readonly rows = computed(() => toRows(this.shown().items, this.shown().untraced));
  readonly summary = computed(() => this.trace().summary);

  /**
   * Requirement tags of model elements (ADR 0021): each with the names of the test cases
   * that cover it, narrowed by the search text.
   */
  readonly requirements = computed(() => {
    const t = this.trace();
    const names = new Map<string, string>();
    for (const tc of [...t.items.flatMap(i => i.testCases), ...t.untraced]) names.set(tc.id, tc.name);
    const q = this.search().trim().toLowerCase();
    return (t.requirements ?? [])
      .map(r => ({
        requirement: r.requirement,
        elements: r.taggedElements.length,
        tests: r.testCaseIds.map(id => ({ id, name: names.get(id) ?? id })),
      }))
      .filter(r => this.view() === 'matrix' || r.tests.length === 0)
      .filter(r => !q || r.requirement.toLowerCase().includes(q)
        || r.tests.some(t => t.name.toLowerCase().includes(q)));
  });

  constructor() {
    // Another project: its components and features are others too.
    effect(() => {
      this.projectId();
      untracked(() => { this.componentId.set(''); this.featureId.set(''); });
    });
    effect(() => {
      const query = {
        projectId: this.projectId(),
        componentId: this.componentId() || undefined,
        featureId: this.featureId() || undefined,
        gap: this.gap() ?? undefined,
      };
      untracked(() => void this.load(query));
    });
  }

  /** Loads the trace again after an error. */
  retry(): void {
    void this.load({
      projectId: this.projectId(),
      componentId: this.componentId() || undefined,
      featureId: this.featureId() || undefined,
      gap: this.gap() ?? undefined,
    });
  }

  private async load(q: {
    projectId: string | null; componentId?: string; featureId?: string; gap?: TraceGap;
  }): Promise<void> {
    if (!q.projectId) {
      this.trace.set(EMPTY);
      return;
    }
    const request = ++this.requests;
    this.loading.set(true);
    try {
      const trace = await this.api.get(q.projectId, q);
      if (request !== this.requests) return;
      this.trace.set(trace);
      this.error.set(null);
    } catch (e) {
      if (request !== this.requests) return;
      this.trace.set(EMPTY);
      this.error.set(e instanceof ApiError ? e.message : 'The traceability could not be loaded.');
    } finally {
      if (request === this.requests) this.loading.set(false);
    }
  }

  // ── Filters ───────────────────────────────────────────────────────────────
  setProject(id: string): void {
    if (this.projects().some(p => p.id === id)) this.scope.projectId.set(id);
  }

  setComponent(id: string): void {
    this.componentId.set(id);
    this.featureId.set('');
  }

  setGap(value: string): void {
    this.gap.set(GAPS.some(g => g.value === value) ? (value as TraceGap) : null);
  }

  setView(view: string): void {
    if (view !== 'matrix' && view !== 'gaps') return;
    this.view.set(view);
    // The gaps tab always shows one gap; the matrix shows whatever was chosen.
    if (view === 'gaps' && !this.gap()) this.gap.set('untraced');
  }

  gapCount(gap: TraceGap): number {
    const s = this.summary();
    return gap === 'untraced' ? s.untraced : gap === 'unimplemented' ? s.unimplemented : s.noElements;
  }

  /** All gaps together: the counter of the gaps tab. */
  gapTotal(): number {
    const s = this.summary();
    return s.untraced + s.unimplemented + s.noElements + (s.untestedRequirements ?? 0);
  }

  gapHint(gap: TraceGap | null): string {
    return GAPS.find(g => g.value === gap)?.hint ?? '';
  }

  resultVariant(status: string): 'success' | 'neutral' | 'danger' {
    return status === 'passed' ? 'success' : status === 'skipped' ? 'neutral' : 'danger';
  }

  resultIcon(status: string): string {
    return status === 'passed' ? 'check_circle' : status === 'skipped' ? 'remove_circle' : 'error';
  }

  gapLabel(gap: TraceGap | null): string {
    return GAPS.find(g => g.value === gap)?.label ?? '';
  }

  // ── Row helpers ───────────────────────────────────────────────────────────
  readonly resultLabel = resultLabel;
  href(url: string | undefined): string | null { return safeExternalUrl(url); }
  label(url: string | undefined): string { return linkLabel(url) || (url ?? ''); }
  noElement(item: TraceItem): boolean { return coversNoElement(item); }
  unimplemented(tc: TraceTestCase): boolean { return !tc.implementationUrl; }

  // ── Export ────────────────────────────────────────────────────────────────
  exportCsv(): void {
    const rows = this.rows();
    if (!rows.length) return;
    const url = URL.createObjectURL(
      new Blob([toCsv(rows, this.names(), tagsByTestCase(this.trace().requirements))], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'traceability.csv';
    a.click();
    URL.revokeObjectURL(url);
  }
}
