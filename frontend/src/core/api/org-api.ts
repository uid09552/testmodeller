import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { callApi } from './api-error';
import {
  ModelInput, ModelLayoutDoc, StateInput, TestCase, TestCaseInput, TransitionInput, Variable,
} from './api.types';

const BASE = '/api/v1';

/** Audit fields every stored entity carries. */
export interface Audit {
  id: string;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface Project extends Audit { name: string; description?: string }
export interface Component extends Audit { projectId: string; name: string }
export interface Feature extends Audit {
  componentId: string;
  name: string;
  description?: string;
  scenarioDescription?: string;
}
export interface ModelSummary extends Audit {
  featureId: string;
  name: string;
  status?: string;
  stateCount: number;
  transitionCount: number;
}
/** Why a generated test case no longer fits its model (`StaleReason` in openapi.yaml). */
export interface StaleReason {
  code: 'STEP_UNASSIGNED' | 'STEPS_DISCONNECTED' | 'NOT_FROM_INITIAL' | 'GUARD_UNSATISFIABLE';
  stepOrder?: number;
  message: string;
}
export interface StaleTest { testCaseId: string; reasons: StaleReason[] }

/** `SimulationRequest` / `SimulationStep` in openapi.yaml. */
export interface SimulationRequest {
  graph: ModelInput;
  stateId?: string;
  env?: Record<string, unknown>;
  take?: string;
}
export interface SimulationStep {
  stateId: string;
  env: Record<string, unknown>;
  final: boolean;
  transitions: { transitionId: string; enabled: boolean; reason?: string }[];
}

/** `Coverage` in openapi.yaml. */
/** `CoverageCriterion` in openapi.yaml. */
export type CoverageCriterion =
  | 'state' | 'transition' | 'transition-pair' | 'bounded-paths'
  | 'prime-paths' | 'reach-element' | 'random' | 'requirement' | 'sneak-path';
/** `GenerationRequest`. */
export interface GenerationRequest {
  criterion: CoverageCriterion;
  seed?: number;
  /** Required for `bounded-paths`. */
  maxPathLength?: number;
  /** Required for `reach-element`: a state or transition of the model. */
  targetId?: string;
  /** `random`: stop after this many test cases. */
  stopAfterTests?: number;
  /** `random`: stop once this percentage of transitions is covered. */
  stopAtCoverage?: number;
  /** Test data per path from the variables' partitions (ADR 0026). */
  data?: 'none' | 'boundary' | 'pairwise';
  /** Most data rows per path (1..1000, default 100). */
  maxDataRows?: number;
  /** Also walk the models of the feature linked through shared states (ADR 0030). */
  compose?: boolean;
  save?: boolean;
}
/** `GenerationResult`. */
export interface GenerationResult {
  seed?: number;
  testCases: TestCase[];
  coverage: Coverage;
  skippedPaths?: { transitionIds?: string[]; reason?: string }[];
}

export interface Coverage {
  states: { covered: number; total: number };
  transitions: { covered: number; total: number };
  uncoveredStateIds?: string[];
  uncoveredTransitionIds?: string[];
  /** Requirement tags on the model's elements; absent when none is tagged. */
  requirements?: { covered: number; total: number };
  uncoveredRequirements?: string[];
}
/** One entry of a model's version history (`GET /models/{id}/versions`). */
export interface ModelVersion { version: number; createdAt: string; summary?: string }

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
  private readonly http = inject(HttpClient);

  // ── Reading the tree ──────────────────────────────────────────────────────
  async listProjects(): Promise<Project[]> {
    return this.page<Project>(`${BASE}/projects`);
  }

  async listComponents(projectId: string): Promise<Component[]> {
    return this.page<Component>(`${BASE}/projects/${projectId}/components`);
  }

  async listFeatures(componentId: string): Promise<Feature[]> {
    return this.page<Feature>(`${BASE}/components/${componentId}/features`);
  }

  async listModels(featureId: string): Promise<ModelSummary[]> {
    return this.call(() => firstValueFrom(
      this.http.get<ModelSummary[]>(`${BASE}/features/${featureId}/models`)));
  }

  // ── Renaming and deleting ─────────────────────────────────────────────────
  async renameProject(id: string, name: string): Promise<Project> {
    return this.call(async () => {
      const cur = await firstValueFrom(this.http.get<Project>(`${BASE}/projects/${id}`));
      return firstValueFrom(this.http.patch<Project>(
        `${BASE}/projects/${id}`, { name, description: cur.description },
        { headers: { 'If-Match': String(cur.version) } }));
    });
  }

  async renameComponent(id: string, name: string): Promise<Component> {
    return this.call(async () => {
      const cur = await firstValueFrom(this.http.get<Component>(`${BASE}/components/${id}`));
      return firstValueFrom(this.http.patch<Component>(
        `${BASE}/components/${id}`, { name },
        { headers: { 'If-Match': String(cur.version) } }));
    });
  }

  async renameFeature(id: string, name: string): Promise<Feature> {
    const cur = await this.getFeature(id);
    return this.updateFeature(id, cur.version, { name });
  }

  async renameModel(id: string, name: string): Promise<ModelSummary> {
    return this.call(async () => {
      const cur = await firstValueFrom(this.http.get<Model>(`${BASE}/models/${id}`));
      return firstValueFrom(this.http.patch<ModelSummary>(
        `${BASE}/models/${id}`, { name },
        { headers: { 'If-Match': String(cur.version) } }));
    });
  }

  async deleteProject(id: string): Promise<void> {
    await this.call(() => firstValueFrom(this.http.delete<void>(`${BASE}/projects/${id}`)));
  }

  async deleteComponent(id: string): Promise<void> {
    await this.call(() => firstValueFrom(
      this.http.delete<void>(`${BASE}/components/${id}`, { params: { cascade: true } })));
  }

  async deleteFeature(id: string): Promise<void> {
    await this.call(() => firstValueFrom(
      this.http.delete<void>(`${BASE}/features/${id}`, { params: { cascade: true } })));
  }

  async getTestCase(id: string): Promise<TestCase> {
    return this.call(() =>
      firstValueFrom(this.http.get<TestCase>(`${BASE}/test-cases/${id}`)));
  }

  async createProject(name: string): Promise<Project> {
    return this.call(() => firstValueFrom(
      this.http.post<Project>(`${BASE}/projects`, { name })));
  }

  async createComponent(projectId: string, name: string): Promise<Component> {
    return this.call(() => firstValueFrom(
      this.http.post<Component>(`${BASE}/projects/${projectId}/components`, { name })));
  }

  async createFeature(
    componentId: string, name: string, scenarioDescription?: string,
  ): Promise<Feature> {
    return this.call(() => firstValueFrom(
      this.http.post<Feature>(`${BASE}/components/${componentId}/features`, {
        name, scenarioDescription,
      })));
  }

  async updateFeature(
    featureId: string, version: number, patch: Partial<Feature>,
  ): Promise<Feature> {
    return this.call(() => firstValueFrom(
      this.http.patch<Feature>(`${BASE}/features/${featureId}`, patch, {
        headers: { 'If-Match': String(version) },
      })));
  }

  async getFeature(featureId: string): Promise<Feature> {
    return this.call(() =>
      firstValueFrom(this.http.get<Feature>(`${BASE}/features/${featureId}`)));
  }

  async createModel(featureId: string, input: ModelInput): Promise<Model> {
    return this.call(() => firstValueFrom(
      this.http.post<Model>(`${BASE}/features/${featureId}/models`, input)));
  }

  async getModel(modelId: string): Promise<Model> {
    return this.call(() =>
      firstValueFrom(this.http.get<Model>(`${BASE}/models/${modelId}`)));
  }

  /** Atomic graph save; `If-Match` makes a concurrent edit a 412, not a clobber. */
  async replaceModel(modelId: string, version: number, input: ModelInput): Promise<Model> {
    return this.call(() => firstValueFrom(
      this.http.put<Model>(`${BASE}/models/${modelId}`, input, {
        headers: { 'If-Match': String(version) },
      })));
  }

  async deleteModel(modelId: string): Promise<void> {
    await this.call(() => firstValueFrom(
      this.http.delete<void>(`${BASE}/models/${modelId}`)));
  }

  /** `GET /models/{id}/coverage`: coverage of the saved model by assigned test cases. */
  async modelCoverage(modelId: string): Promise<Coverage> {
    return this.call(() => firstValueFrom(
      this.http.get<Coverage>(`${BASE}/models/${modelId}/coverage`)));
  }

  /** `POST /models/{id}/simulate`: one step on the graph sent; nothing is stored. */
  async simulate(modelId: string, req: SimulationRequest): Promise<SimulationStep> {
    return this.call(() => firstValueFrom(
      this.http.post<SimulationStep>(`${BASE}/models/${modelId}/simulate`, req)));
  }

  /** `GET /models/{id}/stale-tests`: generated test cases that no longer fit the model. */
  async staleTests(modelId: string): Promise<StaleTest[]> {
    return this.call(() => firstValueFrom(
      this.http.get<StaleTest[]>(`${BASE}/models/${modelId}/stale-tests`)));
  }

  // ── Test cases ────────────────────────────────────────────────────────────
  /** `GET /models/{id}/test-cases` — every test case assigned in the model. */
  /** `POST /models/{id}/generate`: deterministic for model, criterion and seed; stored only with `save`. */
  async generate(modelId: string, req: GenerationRequest): Promise<GenerationResult> {
    return this.call(() => firstValueFrom(
      this.http.post<GenerationResult>(`${BASE}/models/${modelId}/generate`, req)));
  }

  /** Version history, newest first. */
  async modelVersions(modelId: string): Promise<ModelVersion[]> {
    return this.call(() => firstValueFrom(
      this.http.get<ModelVersion[]>(`${BASE}/models/${modelId}/versions`)));
  }

  /** Compares version `from` with version `to`, or with the current model when omitted. */
  async compareVersions(modelId: string, from: number, to?: number): Promise<ModelComparison> {
    const query = to === undefined ? `from=${from}` : `from=${from}&to=${to}`;
    return this.call(() => firstValueFrom(
      this.http.get<ModelComparison>(`${BASE}/models/${modelId}/versions/compare?${query}`)));
  }

  /** Restores a version as a new version. */
  async restoreVersion(modelId: string, version: number): Promise<Model> {
    return this.call(() => firstValueFrom(
      this.http.post<Model>(`${BASE}/models/${modelId}/versions/${version}/restore`, {})));
  }

  async modelTestCases(modelId: string): Promise<TestCase[]> {
    return this.call(() => firstValueFrom(
      this.http.get<TestCase[]>(`${BASE}/models/${modelId}/test-cases`)));
  }

  async createTestCase(featureId: string, input: TestCaseInput): Promise<TestCase> {
    return this.call(() => firstValueFrom(
      this.http.post<TestCase>(`${BASE}/features/${featureId}/test-cases`, input)));
  }

  async replaceTestCase(id: string, version: number, input: TestCaseInput): Promise<TestCase> {
    return this.call(() => firstValueFrom(
      this.http.put<TestCase>(`${BASE}/test-cases/${id}`, input, {
        headers: { 'If-Match': String(version) },
      })));
  }

  async deleteTestCase(id: string): Promise<void> {
    await this.call(() => firstValueFrom(
      this.http.delete<void>(`${BASE}/test-cases/${id}`)));
  }

  /** Every item of a cursor-paged list. */
  private async page<T>(url: string): Promise<T[]> {
    const items: T[] = [];
    let cursor: string | null | undefined;
    do {
      const params: Record<string, string> = { limit: '200' };
      if (cursor) params['cursor'] = cursor;
      const res = await this.call(() => firstValueFrom(
        this.http.get<{ items: T[]; nextCursor?: string | null }>(url, { params })));
      items.push(...res.items);
      cursor = res.nextCursor;
    } while (cursor);
    return items;
  }

  private readonly call = callApi;
}
