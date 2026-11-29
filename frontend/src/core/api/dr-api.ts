import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { callApi } from './api-error';

/** Base path of the API; the dev server proxies it (frontend/proxy.conf.json). */
const BASE = '/api/v1/dr';
const PROJECTS = '/api/v1/projects';

/** Criticality of an IT service; tier1 is the most critical. */
export type Criticality = 'tier1' | 'tier2' | 'tier3' | 'tier4';

/** The disaster recovery fields of an IT service, which is a project (openapi-dr.yaml → ServiceInput). */
export interface ServiceInput {
  owner?: string;
  criticality?: Criticality;
  mtpdMinutes?: number | null;
  rtoMinutes?: number | null;
  rpoMinutes?: number | null;
}

/** A project as an IT service: its name and description are the project's. */
export interface DrService extends ServiceInput {
  id: string;
  name: string;
  description?: string;
  version: number;
  createdAt: string;
  updatedAt: string;
}

/** The item kinds of the generic routes; the path segment is the kind. */
export type ItemKind =
  | 'elements' | 'disruptions' | 'runbooks' | 'tests' | 'action-items'
  | 'dependencies' | 'business-impacts' | 'strategies' | 'roles' | 'communication-rules' | 'diagram';

/** An item of an IT service; `data` is the kind's input as stored. */
export interface DrItem {
  id: string;
  kind: string;
  version: number;
  data: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export type StepState = 'pending' | 'in_progress' | 'done' | 'failed' | 'skipped';

export interface RunStep {
  id: string;
  title: string;
  phase: string;
  instructions: string;
  ownerRole: string;
  expectedResult: string;
  state: StepState;
  note?: string;
  updatedAt?: string;
  updatedBy?: string;
}

export interface Run {
  id: string;
  version: number;
  status: 'active' | 'closed';
  outcome?: 'completed' | 'aborted';
  runbookId: string;
  runbookName: string;
  declaredBy?: string;
  declaredAt: string;
  closedAt?: string;
  lessonsLearned?: string;
  steps: RunStep[];
}

export interface Gap {
  code: string;
  message: string;
}

export interface Readiness {
  serviceId: string;
  score: number;
  gaps: Gap[];
}

export interface CockpitRow {
  serviceId: string;
  name: string;
  criticality: Criticality;
  score: number;
  gapCount: number;
}

export interface Cockpit {
  averageScore: number;
  services: CockpitRow[];
}

export interface AuditEntry {
  id: number;
  actor?: string;
  action: string;
  entity: string;
  entityId?: string;
  at: string;
}

export interface Spof {
  target: string;
  targetElementId?: string;
  reason: 'shared_critical_dependency' | 'critical_without_dr_plan';
}

export interface DependencyAnalysis {
  restoreOrder: string[];
  cyclic: string[];
  singlePointsOfFailure: Spof[];
  rtoConflicts: {
    dependencyId: string; elementId: string; elementRtoMinutes: number; dependencyRtoMinutes: number;
  }[];
}

export interface StrategyCheck {
  strategyId: string;
  status: 'meets' | 'gap' | 'no_objective';
  rtoGapMinutes?: number;
  rpoGapMinutes?: number;
}

export interface Requirement {
  standard: string;
  reference: string;
  title: string;
  status: 'met' | 'partial' | 'open';
  hint: string;
}

export interface Template {
  id: string;
  category: string;
  name: string;
  description: string;
}

export interface PlanVersion {
  id: string;
  version: number;
  approvedAt: string;
  approvedBy?: string;
  readinessScore: number;
  markdown?: string;
}

/** A draft from the assistant. It is not stored: accepting it creates the item. */
export interface Draft {
  /** An item kind, or `profile` for the objectives of the IT service. */
  kind: ItemKind | 'profile';
  data: Record<string, unknown>;
  rationale?: string;
}

export interface AssistantAnswer {
  model: string;
  promptVersion: string;
  proposals: Draft[];
}

/**
 * Disaster recovery API (openapi-dr.yaml, ADR 0032). The tenant is the caller's, decided by
 * the server; no id of a tenant is ever sent.
 */
@Injectable({ providedIn: 'root' })
export class DrApi {
  private readonly http = inject(HttpClient);
  private readonly call = callApi;

  cockpit(): Promise<Cockpit> {
    return this.call(() => firstValueFrom(this.http.get<Cockpit>(`${BASE}/cockpit`)));
  }

  /** The project as an IT service; a project without a profile reads as the defaults. */
  getService(id: string): Promise<DrService> {
    return this.call(() => firstValueFrom(this.http.get<DrService>(`${PROJECTS}/${enc(id)}/dr`)));
  }

  updateService(id: string, version: number, input: ServiceInput): Promise<DrService> {
    return this.call(() =>
      firstValueFrom(
        this.http.patch<DrService>(`${PROJECTS}/${enc(id)}/dr`, input, {
          headers: { 'If-Match': String(version) },
        })));
  }

  readiness(id: string): Promise<Readiness> {
    return this.call(() =>
      firstValueFrom(this.http.get<Readiness>(`${PROJECTS}/${enc(id)}/dr/readiness`)));
  }

  audit(id: string): Promise<AuditEntry[]> {
    return this.call(() =>
      firstValueFrom(this.http.get<AuditEntry[]>(`${PROJECTS}/${enc(id)}/dr/audit`)));
  }

  listItems(service: string, kind: ItemKind): Promise<DrItem[]> {
    return this.call(() =>
      firstValueFrom(this.http.get<DrItem[]>(`${PROJECTS}/${enc(service)}/dr/${kind}`)));
  }

  createItem(service: string, kind: ItemKind, data: Record<string, unknown>): Promise<DrItem> {
    return this.call(() =>
      firstValueFrom(this.http.post<DrItem>(`${PROJECTS}/${enc(service)}/dr/${kind}`, data)));
  }

  replaceItem(
    service: string, kind: ItemKind, id: string, data: Record<string, unknown>,
  ): Promise<DrItem> {
    return this.call(() =>
      firstValueFrom(
        this.http.put<DrItem>(`${PROJECTS}/${enc(service)}/dr/${kind}/${enc(id)}`, data)));
  }

  deleteItem(service: string, kind: ItemKind, id: string): Promise<void> {
    return this.call(() =>
      firstValueFrom(
        this.http.delete<void>(`${PROJECTS}/${enc(service)}/dr/${kind}/${enc(id)}`)));
  }

  dependencyAnalysis(service: string): Promise<DependencyAnalysis> {
    return this.call(() =>
      firstValueFrom(
        this.http.get<DependencyAnalysis>(`${PROJECTS}/${enc(service)}/dr/dependency-analysis`)));
  }

  strategyCheck(service: string): Promise<StrategyCheck[]> {
    return this.call(() =>
      firstValueFrom(this.http.get<StrategyCheck[]>(`${PROJECTS}/${enc(service)}/dr/strategy-check`)));
  }

  compliance(service: string): Promise<Requirement[]> {
    return this.call(() =>
      firstValueFrom(this.http.get<Requirement[]>(`${PROJECTS}/${enc(service)}/dr/compliance`)));
  }

  suggestions(service: string): Promise<Template[]> {
    return this.call(() =>
      firstValueFrom(
        this.http.get<Template[]>(`${PROJECTS}/${enc(service)}/dr/disruption-suggestions`)));
  }

  /** The draft handbook as Markdown text. */
  handbook(service: string): Promise<string> {
    return this.call(() =>
      firstValueFrom(
        this.http.get(`${PROJECTS}/${enc(service)}/dr/handbook`, { responseType: 'text' })));
  }

  planVersions(service: string): Promise<PlanVersion[]> {
    return this.call(() =>
      firstValueFrom(this.http.get<PlanVersion[]>(`${PROJECTS}/${enc(service)}/dr/plan-versions`)));
  }

  planVersion(service: string, id: string): Promise<PlanVersion> {
    return this.call(() =>
      firstValueFrom(
        this.http.get<PlanVersion>(`${PROJECTS}/${enc(service)}/dr/plan-versions/${enc(id)}`)));
  }

  approvePlan(service: string): Promise<PlanVersion> {
    return this.call(() =>
      firstValueFrom(
        this.http.post<PlanVersion>(`${PROJECTS}/${enc(service)}/dr/plan-versions`, {})));
  }

  /** Drafts for one stage of the guide; nothing is stored. */
  assistant(
    service: string, body: { stage: string; kind?: string; prompt?: string; count?: number },
  ): Promise<AssistantAnswer> {
    return this.call(() =>
      firstValueFrom(this.http.post<AssistantAnswer>(`${PROJECTS}/${enc(service)}/dr/assistant`, body)));
  }

  listRuns(service: string): Promise<Run[]> {
    return this.call(() =>
      firstValueFrom(this.http.get<Run[]>(`${PROJECTS}/${enc(service)}/dr/runs`)));
  }

  declareRun(service: string, runbookId: string): Promise<Run> {
    return this.call(() =>
      firstValueFrom(this.http.post<Run>(`${PROJECTS}/${enc(service)}/dr/runs`, { runbookId })));
  }

  transitionStep(
    service: string, run: Run, step: string, state: StepState, note?: string,
  ): Promise<Run> {
    return this.call(() =>
      firstValueFrom(
        this.http.post<Run>(
          `${PROJECTS}/${enc(service)}/dr/runs/${enc(run.id)}/steps/${enc(step)}/transition`,
          note ? { state, note } : { state },
          { headers: { 'If-Match': String(run.version) } },
        )));
  }

  closeRun(service: string, run: Run, lessonsLearned?: string): Promise<Run> {
    return this.call(() =>
      firstValueFrom(
        this.http.post<Run>(
          `${PROJECTS}/${enc(service)}/dr/runs/${enc(run.id)}/close`,
          lessonsLearned ? { lessonsLearned } : {},
          { headers: { 'If-Match': String(run.version) } },
        )));
  }
}

const enc = encodeURIComponent;
