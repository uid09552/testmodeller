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

  /** `GET /models/{id}/test-cases` — every test case assigned in the model. */
  async modelTestCases(modelId: string): Promise<TestCase[]> {
    return this.api.get<TestCase[]>(`/models/${modelId}/test-cases`);
  }

  async createTestCase(featureId: string, input: TestCaseInput): Promise<TestCase> {
    return this.api.post<TestCase>(`/features/${featureId}/test-cases`, input);
  }

  async replaceTestCase(id: string, version: number, input: TestCaseInput): Promise<TestCase> {
    return this.api.put<TestCase>(`/test-cases/${id}`, input, { version });
  }

  async deleteTestCase(id: string): Promise<void> {
    await this.api.delete(`/test-cases/${id}`);
  }
}
