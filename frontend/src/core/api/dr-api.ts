import { inject, Injectable } from '@angular/core';
import { ApiClient } from './api-client';
import type { components } from './generated/openapi-dr';

type Schemas = components['schemas'];

/** Path of one IT service's plan below the API base: `/projects/{id}/dr`. */
const plan = (service: string) => `/projects/${encodeURIComponent(service)}/dr`;

/** Criticality of an IT service; tier1 is the most critical. */
export type Criticality = Schemas['Criticality'];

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

export type EvidenceTarget = Schemas['EvidenceTarget'];
export type EvidenceFile = Schemas['EvidenceFile'];

export type StepState = Schemas['StepState'];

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

export type Readiness = Schemas['Readiness'];

export interface CockpitRow {
  serviceId: string;
  name: string;
  criticality: Criticality;
  score: number;
  gapCount: number;
}

export type Cockpit = Schemas['Cockpit'];

export type AuditEntry = Schemas['AuditEntry'];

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
  private readonly api = inject(ApiClient);

  cockpit(): Promise<Cockpit> {
    return this.api.get<Cockpit>('/dr/cockpit');
  }

  /** The project as an IT service with its plan; 404 when the project has no plan (ADR 0044). */
  getService(id: string): Promise<DrService> {
    return this.api.get<DrService>(plan(id));
  }

  /** Creates the plan of a project, at the defaults (409 if it has one). */
  createPlan(id: string): Promise<DrService> {
    return this.api.post<DrService>(plan(id));
  }

  /** Deletes the plan with everything in it; the project stays. */
  deletePlan(id: string): Promise<void> {
    return this.api.delete(plan(id));
  }

  updateService(id: string, version: number, input: ServiceInput): Promise<DrService> {
    return this.api.patch<DrService>(plan(id), input, { version });
  }

  readiness(id: string): Promise<Readiness> {
    return this.api.get<Readiness>(`${plan(id)}/readiness`);
  }

  audit(id: string): Promise<AuditEntry[]> {
    return this.api.get<AuditEntry[]>(`${plan(id)}/audit`);
  }

  listItems(service: string, kind: ItemKind): Promise<DrItem[]> {
    return this.api.get<DrItem[]>(`${plan(service)}/${kind}`);
  }

  createItem(service: string, kind: ItemKind, data: Record<string, unknown>): Promise<DrItem> {
    return this.api.post<DrItem>(`${plan(service)}/${kind}`, data);
  }

  replaceItem(
    service: string, kind: ItemKind, id: string, data: Record<string, unknown>,
  ): Promise<DrItem> {
    return this.api.put<DrItem>(`${plan(service)}/${kind}/${enc(id)}`, data);
  }

  deleteItem(service: string, kind: ItemKind, id: string): Promise<void> {
    return this.api.delete(`${plan(service)}/${kind}/${enc(id)}`);
  }

  dependencyAnalysis(service: string): Promise<DependencyAnalysis> {
    return this.api.get<DependencyAnalysis>(`${plan(service)}/dependency-analysis`);
  }

  strategyCheck(service: string): Promise<StrategyCheck[]> {
    return this.api.get<StrategyCheck[]>(`${plan(service)}/strategy-check`);
  }

  compliance(service: string): Promise<Requirement[]> {
    return this.api.get<Requirement[]>(`${plan(service)}/compliance`);
  }

  suggestions(service: string): Promise<Template[]> {
    return this.api.get<Template[]>(`${plan(service)}/disruption-suggestions`);
  }

  /** Evidence files of the plan, or of one run, test or action item. */
  listEvidence(service: string, target?: { kind: EvidenceTarget; id: string }): Promise<EvidenceFile[]> {
    return this.api.get<EvidenceFile[]>(`${plan(service)}/evidence`, {
      params: target ? { targetKind: target.kind, targetId: target.id } : {},
    });
  }

  /** Attaches a file; the file is the body and the server checks its type and content. */
  uploadEvidence(
    service: string, target: { kind: EvidenceTarget; id: string; stepId?: string }, file: File,
  ): Promise<EvidenceFile> {
    return this.api.post<EvidenceFile>(`${plan(service)}/evidence`, file, {
      params: { targetKind: target.kind, targetId: target.id, stepId: target.stepId, name: file.name },
      headers: { 'Content-Type': 'application/octet-stream' },
    });
  }

  downloadEvidence(service: string, file: string): Promise<Blob> {
    return this.api.getBlob(`${plan(service)}/evidence/${encodeURIComponent(file)}`);
  }

  deleteEvidence(service: string, file: string): Promise<void> {
    return this.api.delete(`${plan(service)}/evidence/${encodeURIComponent(file)}`);
  }

  /** Every file and a manifest with checksums, as a zip. */
  evidencePackage(service: string): Promise<Blob> {
    return this.api.getBlob(`${plan(service)}/evidence-package`);
  }

  /** The draft handbook as Markdown text. */
  handbook(service: string): Promise<string> {
    return this.api.getText(`${plan(service)}/handbook`);
  }

  planVersions(service: string): Promise<PlanVersion[]> {
    return this.api.get<PlanVersion[]>(`${plan(service)}/plan-versions`);
  }

  planVersion(service: string, id: string): Promise<PlanVersion> {
    return this.api.get<PlanVersion>(`${plan(service)}/plan-versions/${enc(id)}`);
  }

  approvePlan(service: string): Promise<PlanVersion> {
    return this.api.post<PlanVersion>(`${plan(service)}/plan-versions`, {});
  }

  /** Drafts for one stage of the guide; nothing is stored. */
  assistant(
    service: string, body: { stage: string; kind?: string; prompt?: string; count?: number },
  ): Promise<AssistantAnswer> {
    return this.api.post<AssistantAnswer>(`${plan(service)}/assistant`, body);
  }

  listRuns(service: string): Promise<Run[]> {
    return this.api.get<Run[]>(`${plan(service)}/runs`);
  }

  declareRun(service: string, runbookId: string): Promise<Run> {
    return this.api.post<Run>(`${plan(service)}/runs`, { runbookId });
  }

  transitionStep(
    service: string, run: Run, step: string, state: StepState, note?: string,
  ): Promise<Run> {
    return this.api.post<Run>(
      `${plan(service)}/runs/${enc(run.id)}/steps/${enc(step)}/transition`,
      note ? { state, note } : { state },
      { version: run.version });
  }

  closeRun(service: string, run: Run, lessonsLearned?: string): Promise<Run> {
    return this.api.post<Run>(
      `${plan(service)}/runs/${enc(run.id)}/close`,
      lessonsLearned ? { lessonsLearned } : {},
      { version: run.version });
  }
}

const enc = encodeURIComponent;
