import { inject, Injectable } from '@angular/core';
import { ApiClient } from './api-client';
import type { components } from './generated/openapi';
import {
  ModelInput, ModelLayoutDoc, StateInput, TestCase, TestCaseInput, TransitionInput, Variable,
} from './api.types';

type Schemas = components['schemas'];

/** Audit fields every stored entity carries. */
export interface Audit {
  id: string;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export type Project = Schemas['Project'];
export type Component = Schemas['Component'];
export type Feature = Schemas['Feature'];
export interface ModelSummary extends Audit {
  featureId: string;
  name: string;
  status?: string;
  stateCount: number;
  transitionCount: number;
}
/** Query of `GET /test-cases` and its facets and groups: names as in openapi.yaml, lists comma-separated. */
export type TestCaseRowQuery = Record<string, string | number | undefined>;
/** A value of a column filter or a group, with its number of test cases. */
export interface TestValue { key: string; label: string; count: number }
export type TestField = Schemas['TestField'];
/** A test case with where it lives (`TestCaseRow` in openapi.yaml). */
export interface TestCaseRow {
  number: number;
  testCase: TestCase;
  projectId: string;
  projectName: string;
  componentId: string;
  componentName: string;
  featureName: string;
  modelId?: string;
  modelName?: string;
  stateId?: string;
  stateName?: string;
}
export type SavedView = Schemas['SavedView'];
export type AuditLogEntry = Schemas['AuditLogEntry'];
export interface AuditFilter { actor?: string; area?: string; from?: string; to?: string; limit?: number }
export type TestResultTrends = Schemas['TestResultTrends'];
export interface TestCaseRowPage { items: TestCaseRow[]; total: number }
/** Why a generated test case no longer fits its model (`StaleReason` in openapi.yaml). */
export type StaleReason = Schemas['StaleReason'];
export type StaleTest = Schemas['StaleTest'];

/** `SimulationRequest` / `SimulationStep` in openapi.yaml. */
export interface SimulationRequest {
  graph: ModelInput;
  stateId?: string;
  env?: Record<string, unknown>;
  take?: string;
}
export type SimulationStep = Schemas['SimulationStep'];

/** `Coverage` in openapi.yaml. */
/** `CoverageCriterion` in openapi.yaml. */
export type CoverageCriterion = Schemas['CoverageCriterion'];
/** `GenerationRequest`. */
export type GenerationRequest = Schemas['GenerationRequest'];
/** `GenerationResult`. */
export interface GenerationResult {
  seed?: number;
  testCases: TestCase[];
  coverage: Coverage;
  skippedPaths?: { transitionIds?: string[]; reason?: string }[];
}

export type Coverage = Schemas['Coverage'];
/** One entry of a model's version history (`GET /models/{id}/versions`). */
export type ModelVersion = Schemas['ModelVersion'];

/** Added, removed and changed elements of one kind (`ModelComparison`). */
export interface ElementDiff<T> {
  added: T[];
  removed: T[];
  changed: { before: T; after: T; fields: string[] }[];
}

/** `GET /models/{id}/versions/compare`: what differs between two versions. */
export interface ModelComparison {
  meta: { fields: string[] };
  states: ElementDiff<{ id: string; name: string }>;
  transitions: ElementDiff<{ id: string; event: string; from: string; to: string }>;
  variables: ElementDiff<{ name: string }>;
}

export interface Model extends ModelSummary {
  description?: string;
  status?: string;
  variables?: Variable[];
  states: StateInput[];
  transitions: TransitionInput[];
  layout?: ModelLayoutDoc;
}

/**
 * Projects, components, features and models (tags `Projects`, `Components`,
 * `Features` and `Models` in openapi.yaml).
 *
 * Used by `ExplorerStore` for the tree and by
 * `ModelPersistenceService` to store the model itself.
 */
@Injectable({ providedIn: 'root' })
export class OrgApi {
  private readonly api = inject(ApiClient);

  // ── Reading the tree ──────────────────────────────────────────────────────
  async listProjects(): Promise<Project[]> {
    return this.api.allPages<Project>('/projects');
  }

  async listComponents(projectId: string): Promise<Component[]> {
    return this.api.allPages<Component>(`/projects/${projectId}/components`);
  }

  async listFeatures(componentId: string): Promise<Feature[]> {
    return this.api.allPages<Feature>(`/components/${componentId}/features`);
  }

  async listModels(featureId: string): Promise<ModelSummary[]> {
    return this.api.get<ModelSummary[]>(`/features/${featureId}/models`);
  }

  // ── Renaming and deleting ─────────────────────────────────────────────────
  async renameProject(id: string, name: string): Promise<Project> {
    const cur = await this.api.get<Project>(`/projects/${id}`);
    return this.api.patch<Project>(
      `/projects/${id}`, { name, description: cur.description }, { version: cur.version });
  }

  async renameComponent(id: string, name: string): Promise<Component> {
    const cur = await this.api.get<Component>(`/components/${id}`);
    return this.api.patch<Component>(`/components/${id}`, { name }, { version: cur.version });
  }

  async renameFeature(id: string, name: string): Promise<Feature> {
    const cur = await this.getFeature(id);
    return this.updateFeature(id, cur.version, { name });
  }

  async renameModel(id: string, name: string): Promise<ModelSummary> {
    const cur = await this.api.get<Model>(`/models/${id}`);
    return this.api.patch<ModelSummary>(`/models/${id}`, { name }, { version: cur.version });
  }

  async setModelStatus(id: string, status: 'draft' | 'ready'): Promise<ModelSummary> {
    const cur = await this.api.get<Model>(`/models/${id}`);
    return this.api.patch<ModelSummary>(`/models/${id}`, { status }, { version: cur.version });
  }

  async duplicateComponent(id: string): Promise<Component> {
    return this.api.post<Component>(`/components/${id}/duplicate`, {});
  }

  async duplicateFeature(id: string): Promise<Feature> {
    return this.api.post<Feature>(`/features/${id}/duplicate`, {});
  }

  async duplicateModel(id: string, name: string): Promise<Model> {
    return this.api.post<Model>(`/models/${id}/duplicate`, { name });
  }

  async deleteProject(id: string): Promise<void> {
    await this.api.delete(`/projects/${id}`);
  }

  async deleteComponent(id: string): Promise<void> {
    await this.api.delete(`/components/${id}`, { params: { cascade: true } });
  }

  async deleteFeature(id: string): Promise<void> {
    await this.api.delete(`/features/${id}`, { params: { cascade: true } });
  }

  async getTestCase(id: string): Promise<TestCase> {
    return this.api.get<TestCase>(`/test-cases/${id}`);
  }

  async createProject(name: string): Promise<Project> {
    return this.api.post<Project>('/projects', { name });
  }

  async createComponent(projectId: string, name: string): Promise<Component> {
    return this.api.post<Component>(`/projects/${projectId}/components`, { name });
  }

  async createFeature(
    componentId: string, name: string, scenarioDescription?: string,
  ): Promise<Feature> {
    return this.api.post<Feature>(`/components/${componentId}/features`, { name, scenarioDescription });
  }

  async updateFeature(
    featureId: string, version: number, patch: Partial<Feature>,
  ): Promise<Feature> {
    return this.api.patch<Feature>(`/features/${featureId}`, patch, { version });
  }

  async getFeature(featureId: string): Promise<Feature> {
    return this.api.get<Feature>(`/features/${featureId}`);
  }

  async createModel(featureId: string, input: ModelInput): Promise<Model> {
    return this.api.post<Model>(`/features/${featureId}/models`, input);
  }

  async getModel(modelId: string): Promise<Model> {
    return this.api.get<Model>(`/models/${modelId}`);
  }

  /** Atomic graph save; `If-Match` makes a concurrent edit a 412, not a clobber. */
  async replaceModel(modelId: string, version: number, input: ModelInput): Promise<Model> {
    return this.api.put<Model>(`/models/${modelId}`, input, { version });
  }

  async deleteModel(modelId: string): Promise<void> {
    await this.api.delete(`/models/${modelId}`);
  }

  /** `GET /models/{id}/coverage`: coverage of the saved model by assigned test cases. */
  async modelCoverage(modelId: string): Promise<Coverage> {
    return this.api.get<Coverage>(`/models/${modelId}/coverage`);
  }

  /** `POST /models/{id}/simulate`: one step on the graph sent; nothing is stored. */
  async simulate(modelId: string, req: SimulationRequest): Promise<SimulationStep> {
    return this.api.post<SimulationStep>(`/models/${modelId}/simulate`, req);
  }

  /** `GET /models/{id}/stale-tests`: generated test cases that no longer fit the model. */
  async staleTests(modelId: string): Promise<StaleTest[]> {
    return this.api.get<StaleTest[]>(`/models/${modelId}/stale-tests`);
  }

  // ── Test cases ────────────────────────────────────────────────────────────
  /** `POST /models/{id}/generate`: deterministic for model, criterion and seed; stored only with `save`. */
  async generate(modelId: string, req: GenerationRequest): Promise<GenerationResult> {
    return this.api.post<GenerationResult>(`/models/${modelId}/generate`, req);
  }

  /** Version history, newest first. */
  async modelVersions(modelId: string): Promise<ModelVersion[]> {
    return this.api.get<ModelVersion[]>(`/models/${modelId}/versions`);
  }

  /** Compares version `from` with version `to`, or with the current model when omitted. */
  async compareVersions(modelId: string, from: number, to?: number): Promise<ModelComparison> {
    return this.api.get<ModelComparison>(
      `/models/${modelId}/versions/compare`, { params: { from, to } });
  }

  /** Restores a version as a new version. */
  async restoreVersion(modelId: string, version: number): Promise<Model> {
    return this.api.post<Model>(`/models/${modelId}/versions/${version}/restore`, {});
  }

  /** `GET /models/{id}/test-cases` — every test case assigned in the model, read page by page. */
  async modelTestCases(modelId: string): Promise<TestCase[]> {
    const all: TestCase[] = [];
    let cursor: string | null = null;
    do {
      const q = `limit=200${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
      const page: { items: TestCase[]; nextCursor?: string | null } =
        await this.api.get(`/models/${modelId}/test-cases?${q}`);
      all.push(...page.items);
      cursor = page.nextCursor ?? null;
    } while (cursor);
    return all;
  }

  /** `GET /test-cases/facets` — the values of one column, under the filters of the other columns (ADR 0070). */
  async testCaseFacet(field: TestField, query: TestCaseRowQuery): Promise<{ total: number; values: TestValue[] }> {
    return this.api.get(`/test-cases/facets?${this.params({ ...query, field })}`);
  }

  /** `GET /test-cases/groups` — the groups of the matching test cases with their counts (ADR 0070). */
  async testCaseGroups(by: TestField, query: TestCaseRowQuery): Promise<{ total: number; groups: TestValue[] }> {
    return this.api.get(`/test-cases/groups?${this.params({ ...query, by })}`);
  }

  private params(query: TestCaseRowQuery): string {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== '') params.set(k, String(v));
    }
    return params.toString();
  }

  /** `GET /test-cases` — one page of the tenant's test cases (ADR 0069). */
  async testCaseRows(query: TestCaseRowQuery): Promise<TestCaseRowPage> {
    return this.api.get<TestCaseRowPage>(`/test-cases?${this.params(query)}`);
  }

  /** Saved views of a project's list (`GET /projects/{id}/views`, ADR 0075). */
  async listViews(projectId: string, area: string): Promise<SavedView[]> {
    return this.api.get<SavedView[]>(`/projects/${projectId}/views?area=${encodeURIComponent(area)}`);
  }

  async createView(projectId: string, area: string, name: string, state: Record<string, unknown>): Promise<SavedView> {
    return this.api.post<SavedView>(`/projects/${projectId}/views`, { area, name, state });
  }

  /** Renames a view; the state is replaced when it is given. */
  async updateView(projectId: string, id: string, name: string, state?: Record<string, unknown>): Promise<SavedView> {
    return this.api.put<SavedView>(`/projects/${projectId}/views/${id}`, state ? { name, state } : { name });
  }

  async deleteView(projectId: string, id: string): Promise<void> {
    return this.api.delete(`/projects/${projectId}/views/${id}`);
  }

  /** `GET /projects/{id}/test-results/trends` — pass rate per run, flaky tests, results per model (ADR 0073). */
  async resultTrends(projectId: string, runs: number): Promise<TestResultTrends> {
    return this.api.get<TestResultTrends>(`/projects/${projectId}/test-results/trends?runs=${runs}`);
  }

  private auditQuery(f: AuditFilter): string {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(f)) if (v !== undefined && v !== '') q.set(k, String(v));
    const s = q.toString();
    return s ? `?${s}` : '';
  }

  /** `GET /audit`: who changed what and when, newest first (Editor only, ADR 0077). */
  async auditLog(f: AuditFilter): Promise<AuditLogEntry[]> {
    return this.api.get<AuditLogEntry[]>(`/audit${this.auditQuery(f)}`);
  }

  /** `GET /audit/export`: the same entries as CSV text. */
  async auditCsv(f: AuditFilter): Promise<string> {
    return this.api.getText(`/audit/export${this.auditQuery(f)}`);
  }

  async createTestCase(featureId: string, input: TestCaseInput): Promise<TestCase> {
    return this.api.post<TestCase>(`/features/${featureId}/test-cases`, input);
  }

  async replaceTestCase(id: string, version: number, input: TestCaseInput): Promise<TestCase> {
    return this.api.put<TestCase>(`/test-cases/${id}`, input, { version });
  }

  /** Moves a test case to another feature of its project; its assignments are cleared. */
  async moveTestCase(id: string, featureId: string): Promise<TestCase> {
    return this.api.post<TestCase>(`/test-cases/${id}/move`, { featureId });
  }

  /** `POST /trash/{id}/restore` — undoes a test case delete within 15 minutes (ADR 0074). */
  async restoreTestCase(id: string): Promise<TestCase> {
    return this.api.post<TestCase>(`/trash/${id}/restore`, {});
  }

  /** One test case per row of the data table (ADR 0076); existing names are skipped. */
  async expandTestCase(id: string): Promise<{ created: TestCase[]; skipped: number }> {
    return this.api.post(`/test-cases/${id}/expand`, {});
  }

  async deleteTestCase(id: string): Promise<void> {
    await this.api.delete(`/test-cases/${id}`);
  }
}
