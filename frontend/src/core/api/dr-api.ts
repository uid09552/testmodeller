import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { callApi } from './api-error';

/** Base path of the API; the dev server proxies it (frontend/proxy.conf.json). */
const BASE = '/api/v1/dr';

/** Criticality of an IT service; tier1 is the most critical. */
export type Criticality = 'tier1' | 'tier2' | 'tier3' | 'tier4';

/** Body of create and change of an IT service (openapi-dr.yaml → ServiceInput). */
export interface ServiceInput {
  name: string;
  description?: string;
  owner?: string;
  criticality?: Criticality;
  mtpdMinutes?: number | null;
  rtoMinutes?: number | null;
  rpoMinutes?: number | null;
}

export interface DrService extends ServiceInput {
  id: string;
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

  listServices(): Promise<DrService[]> {
    return this.call(() => firstValueFrom(this.http.get<DrService[]>(`${BASE}/services`)));
  }

  createService(input: ServiceInput): Promise<DrService> {
    return this.call(() => firstValueFrom(this.http.post<DrService>(`${BASE}/services`, input)));
  }

  updateService(id: string, version: number, input: ServiceInput): Promise<DrService> {
    return this.call(() =>
      firstValueFrom(
        this.http.patch<DrService>(`${BASE}/services/${enc(id)}`, input, {
          headers: { 'If-Match': String(version) },
        })));
  }

  deleteService(id: string): Promise<void> {
    return this.call(() => firstValueFrom(this.http.delete<void>(`${BASE}/services/${enc(id)}`)));
  }

  readiness(id: string): Promise<Readiness> {
    return this.call(() =>
      firstValueFrom(this.http.get<Readiness>(`${BASE}/services/${enc(id)}/readiness`)));
  }

  audit(id: string): Promise<AuditEntry[]> {
    return this.call(() =>
      firstValueFrom(this.http.get<AuditEntry[]>(`${BASE}/services/${enc(id)}/audit`)));
  }

  listItems(service: string, kind: ItemKind): Promise<DrItem[]> {
    return this.call(() =>
      firstValueFrom(this.http.get<DrItem[]>(`${BASE}/services/${enc(service)}/${kind}`)));
  }

  createItem(service: string, kind: ItemKind, data: Record<string, unknown>): Promise<DrItem> {
    return this.call(() =>
      firstValueFrom(this.http.post<DrItem>(`${BASE}/services/${enc(service)}/${kind}`, data)));
  }

  replaceItem(
    service: string, kind: ItemKind, id: string, data: Record<string, unknown>,
  ): Promise<DrItem> {
    return this.call(() =>
      firstValueFrom(
        this.http.put<DrItem>(`${BASE}/services/${enc(service)}/${kind}/${enc(id)}`, data)));
  }

  deleteItem(service: string, kind: ItemKind, id: string): Promise<void> {
    return this.call(() =>
      firstValueFrom(
        this.http.delete<void>(`${BASE}/services/${enc(service)}/${kind}/${enc(id)}`)));
  }

  dependencyAnalysis(service: string): Promise<DependencyAnalysis> {
    return this.call(() =>
      firstValueFrom(
        this.http.get<DependencyAnalysis>(`${BASE}/services/${enc(service)}/dependency-analysis`)));
  }

  strategyCheck(service: string): Promise<StrategyCheck[]> {
    return this.call(() =>
      firstValueFrom(this.http.get<StrategyCheck[]>(`${BASE}/services/${enc(service)}/strategy-check`)));
  }

  compliance(service: string): Promise<Requirement[]> {
    return this.call(() =>
      firstValueFrom(this.http.get<Requirement[]>(`${BASE}/services/${enc(service)}/compliance`)));
  }

  suggestions(service: string): Promise<Template[]> {
    return this.call(() =>
      firstValueFrom(
        this.http.get<Template[]>(`${BASE}/services/${enc(service)}/disruption-suggestions`)));
  }

  /** The draft handbook as Markdown text. */
  handbook(service: string): Promise<string> {
    return this.call(() =>
      firstValueFrom(
        this.http.get(`${BASE}/services/${enc(service)}/handbook`, { responseType: 'text' })));
  }

  planVersions(service: string): Promise<PlanVersion[]> {
    return this.call(() =>
      firstValueFrom(this.http.get<PlanVersion[]>(`${BASE}/services/${enc(service)}/plan-versions`)));
  }

  planVersion(service: string, id: string): Promise<PlanVersion> {
    return this.call(() =>
      firstValueFrom(
        this.http.get<PlanVersion>(`${BASE}/services/${enc(service)}/plan-versions/${enc(id)}`)));
  }

  approvePlan(service: string): Promise<PlanVersion> {
    return this.call(() =>
      firstValueFrom(
        this.http.post<PlanVersion>(`${BASE}/services/${enc(service)}/plan-versions`, {})));
  }

  listRuns(service: string): Promise<Run[]> {
    return this.call(() =>
      firstValueFrom(this.http.get<Run[]>(`${BASE}/services/${enc(service)}/runs`)));
  }

  declareRun(service: string, runbookId: string): Promise<Run> {
    return this.call(() =>
      firstValueFrom(this.http.post<Run>(`${BASE}/services/${enc(service)}/runs`, { runbookId })));
  }

  transitionStep(
    service: string, run: Run, step: string, state: StepState, note?: string,
  ): Promise<Run> {
    return this.call(() =>
      firstValueFrom(
        this.http.post<Run>(
          `${BASE}/services/${enc(service)}/runs/${enc(run.id)}/steps/${enc(step)}/transition`,
          note ? { state, note } : { state },
          { headers: { 'If-Match': String(run.version) } },
        )));
  }

  closeRun(service: string, run: Run, lessonsLearned?: string): Promise<Run> {
    return this.call(() =>
      firstValueFrom(
        this.http.post<Run>(
          `${BASE}/services/${enc(service)}/runs/${enc(run.id)}/close`,
          lessonsLearned ? { lessonsLearned } : {},
          { headers: { 'If-Match': String(run.version) } },
        )));
  }
}

const enc = encodeURIComponent;
