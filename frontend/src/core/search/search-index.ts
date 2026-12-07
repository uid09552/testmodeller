import { computed, inject, Injectable, signal } from '@angular/core';
import { Router } from '@angular/router';
import { OrgApi } from '../api/org-api';
import { readJson, writeJson } from '../persistence/local-store';
import { DR_PAGES } from '../../features/disaster-recovery/state/dr-menu';
import { ExplorerStore } from '../../features/explorer/state/explorer.store';
import { ThreatModelIndex } from '../../features/threat-model/state/threat-model-index';
import { DrIndex } from '../../features/disaster-recovery/state/dr-index';
import { SearchItem } from './search-engine';

const RECENT_KEY = 'search:recent';
const RECENT_MAX = 8;

export type LoadState = 'idle' | 'loading' | 'ready' | 'error';

/**
 * Everything the global search can find. What the Explorer already holds (projects, components, features,
 * models, threat models) is there at once; test cases are searched on the server while the user types.
 */
@Injectable({ providedIn: 'root' })
export class SearchIndex {
  private readonly router = inject(Router);
  private readonly explorer = inject(ExplorerStore);
  private readonly threatModels = inject(ThreatModelIndex);
  private readonly dr = inject(DrIndex);
  private readonly api = inject(OrgApi);

  readonly testCaseState = signal<LoadState>('idle');
  private readonly testCases = signal<SearchItem[]>([]);
  readonly recent = signal<string[]>(readJson<string[]>(RECENT_KEY) ?? []);

  private go(commands: unknown[], extras?: Parameters<Router['navigate']>[1]): void {
    void this.router.navigate(commands, extras);
  }

  private readonly pages = computed<SearchItem[]>(() => [
    { id: 'page:explorer', kind: 'page', title: 'Explore projects', path: 'Explorer', keywords: 'explorer home overview readiness all projects',
      go: () => { this.explorer.select(null); this.go(['/explorer']); } },
    { id: 'page:test-cases', kind: 'page', title: 'Test cases', path: 'Testing', keywords: 'list table gherkin import export results',
      go: () => this.go(['/test-cases']) },
    { id: 'page:coverage', kind: 'page', title: 'Coverage', path: 'Testing', keywords: 'states transitions covered dashboard',
      go: () => this.go(['/coverage']) },
    { id: 'page:traceability', kind: 'page', title: 'Traceability', path: 'Testing', keywords: 'requirements backlog trace matrix gaps',
      go: () => this.go(['/traceability']) },
    { id: 'page:settings', kind: 'page', title: 'Settings', keywords: 'ai provider mcp api keys configuration',
      go: () => this.go(['/settings']) },
    { id: 'page:profile', kind: 'page', title: 'Profile', keywords: 'account user',
      go: () => this.go(['/profile']) },
  ]);

  private readonly explorerItems = computed<SearchItem[]>(() => {
    const out: SearchItem[] = [];
    for (const p of this.explorer.projects()) {
      out.push({
        id: `project:${p.id}`, kind: 'project', title: p.name, keywords: 'it service',
        go: () => { this.explorer.select({ kind: 'project', projectId: p.id }); this.go(['/explorer']); },
      });
      const tm = this.threatModels.of(p.id);
      if (tm) {
        out.push({
          id: `threat:${tm.id}`, kind: 'threat', title: tm.name, path: p.name, keywords: 'threat risk analysis tra security',
          go: () => this.go(['/threat-modeling', p.id]),
        });
      }
      for (const page of this.dr.has(p.id) ? DR_PAGES : []) {
        out.push({
          id: `dr:${p.id}:${page.key}`, kind: 'dr', title: `Disaster recovery: ${page.label}`, path: p.name,
          keywords: 'dr recovery it service plan',
          go: () => this.go(['/disaster-recovery', p.id, page.key]),
        });
      }
      for (const c of p.components) {
        out.push({
          id: `component:${c.id}`, kind: 'component', title: c.name, path: p.name,
          go: () => { this.explorer.select({ kind: 'component', projectId: p.id, componentId: c.id }); this.go(['/explorer']); },
        });
        for (const f of c.features) {
          out.push({
            id: `feature:${f.id}`, kind: 'feature', title: f.name, path: `${p.name} › ${c.name}`, keywords: f.description,
            go: () => {
              this.explorer.select({ kind: 'feature', projectId: p.id, componentId: c.id, featureId: f.id });
              this.go(['/explorer']);
            },
          });
          for (const m of f.models) {
            out.push({
              id: `model:${m.id}`, kind: 'model', title: m.name, path: `${p.name} › ${c.name} › ${f.name}`,
              keywords: `tm ${m.status}`,
              go: () => {
                this.explorer.select({ kind: 'model', projectId: p.id, componentId: c.id, featureId: f.id, modelId: m.id });
                this.go(['/models', m.id]);
              },
            });
          }
        }
      }
    }
    return out;
  });

  /** Every searchable item known right now. */
  readonly items = computed<SearchItem[]>(() => [...this.pages(), ...this.explorerItems(), ...this.testCases()]);

  private searchSeq = 0;

  /**
   * Asks the server for the test cases that match the typed text (at most 50), so a tenant with
   * 100,000 test cases never loads them all (ADR 0069). A newer question makes an older answer stale.
   */
  async searchTestCases(text: string): Promise<void> {
    const q = text.trim();
    const seq = ++this.searchSeq;
    if (q.length < 2) {
      this.testCases.set([]);
      this.testCaseState.set('idle');
      return;
    }
    this.testCaseState.set('loading');
    try {
      const page = await this.api.testCaseRows({ q, limit: 50, sort: 'updated:desc' });
      if (seq !== this.searchSeq) return;
      this.testCases.set(page.items.map((r): SearchItem => {
        const t = r.testCase;
        return {
          id: `testcase:${t.id}`, kind: 'testcase', title: t.name,
          path: [r.projectName, r.componentName, r.featureName, r.modelName].filter(Boolean).join(' › '),
          // The server already matched the text, so the item always passes the client's own ranking.
          keywords: [q, t.description, t.preconditions, ...(t.tags ?? [])].filter(Boolean).join(' '),
          go: () => this.go(['/test-cases'], { queryParams: { open: t.id } }),
        };
      }));
      this.testCaseState.set('ready');
    } catch {
      if (seq !== this.searchSeq) return;
      this.testCases.set([]);
      this.testCaseState.set('error');
    }
  }

  /** Remember a chosen item, so it ranks first next time. */
  remember(id: string): void {
    const next = [id, ...this.recent().filter(x => x !== id)].slice(0, RECENT_MAX);
    this.recent.set(next);
    writeJson(RECENT_KEY, next);
  }
}
