import { inject, Injectable } from '@angular/core';
import { ApiClient } from './api-client';
import type { components } from './generated/openapi';

type Schemas = components['schemas'];

/** Gap types of the `gap` query parameter. */
export type TraceGap = 'untraced' | 'unimplemented' | 'no-elements';

/** A state or transition a test case is assigned to; exactly one id is set. */
export type TraceElement = Schemas['TraceElement'];

export type TraceTestCase = Schemas['TraceabilityTestCase'];

/** A backlog item (a requirement), keyed by its normalised URL. */
export type TraceItem = Schemas['TraceabilityItem'];

export interface TraceSummary {
  backlogItems: number;
  testCases: number;
  untraced: number;
  unimplemented: number;
  noElements: number;
  /** Requirement tags no test case in scope covers (ADR 0021). */
  untestedRequirements?: number;
}

/** A requirement tag of model elements with the test cases covering it. */
export interface TraceRequirement {
  requirement: string;
  taggedElements: { modelId: string; stateId?: string; transitionId?: string }[];
  testCaseIds: string[];
}

export interface Traceability {
  items: TraceItem[];
  untraced: TraceTestCase[];
  requirements?: TraceRequirement[];
  summary: TraceSummary;
}

export interface TraceQuery {
  componentId?: string;
  featureId?: string;
  gap?: TraceGap;
}

/** `GET /projects/{projectId}/traceability` (tag `Traceability` in openapi.yaml). */
@Injectable({ providedIn: 'root' })
export class TraceabilityApi {
  private readonly api = inject(ApiClient);

  async get(projectId: string, query: TraceQuery = {}): Promise<Traceability> {
    const { componentId, featureId, gap } = query;
    return this.api.get<Traceability>(`/projects/${projectId}/traceability`, {
      params: { componentId: componentId || undefined, featureId: featureId || undefined, gap },
    });
  }
}
