import { ApiError } from './api-error';
import { inject, Injectable } from '@angular/core';
import { ApiClient } from './api-client';
import type { components } from './generated/openapi';
import { TestCase } from './api.types';

type Schemas = components['schemas'];

/**
 * Threat model resources (tag `ThreatModel` in openapi.yaml). See
 * docs/specification/09-threat-modeling.md.
 */

export type ArchComponentType =
  | 'web-frontend' | 'mobile-app' | 'desktop-client' | 'browser-extension'
  | 'api-gateway' | 'api' | 'message-broker' | 'webhook' | 'external-connector'
  | 'service' | 'worker' | 'scheduler' | 'serverless-function'
  | 'relational-database' | 'object-storage' | 'cache' | 'search-index' | 'file-store' | 'backup'
  | 'identity-provider' | 'authorization-service' | 'secrets-manager' | 'key-management' | 'audit-service'
  | 'cloud-service' | 'container-platform' | 'cicd-pipeline' | 'third-party-saas' | 'library'
  | 'human-user' | 'external-system' | 'linked-threat-model';
export type ArchLayer =
  | 'client' | 'integration' | 'logic' | 'data' | 'identity-security' | 'platform' | 'external';
export type Criticality = 'low' | 'medium' | 'high' | 'critical';
export type ZoneKind =
  | 'internet' | 'partner' | 'dmz' | 'internal' | 'restricted-data' | 'management'
  | 'identity' | 'cicd' | 'third-party' | 'other';
export type AssetCategory =
  | 'business-data' | 'identity-secrets' | 'software-code' | 'infrastructure'
  | 'security-asset' | 'operational-asset' | 'business-capability';
export type CiaLevel = 'low' | 'medium' | 'high';
export type FlowRelationship =
  | 'calls' | 'sends-data' | 'reads-writes' | 'authenticates-through' | 'trusts' | 'depends-on'
  | 'runs-on' | 'publishes-subscribes' | 'replicates-backs-up' | 'deploys';
export type TriState = 'yes' | 'no' | 'unknown';
export type StrideCategory =
  | 'spoofing' | 'tampering' | 'repudiation' | 'information-disclosure'
  | 'denial-of-service' | 'elevation-of-privilege';
export type ThreatStatus = 'candidate' | 'open' | 'mitigated' | 'accepted' | 'dismissed';
export type RiskLevel = 'low' | 'moderate' | 'high' | 'critical';
export type RiskTreatment = 'undecided' | 'mitigate' | 'avoid' | 'transfer' | 'accept';
export type ThreatFlag =
  | 'no-control' | 'planned-controls-only' | 'unsupported-reduction' | 'overdue' | 'failing-test'
  | 'residual-above-current' | 'unsupported-residual' | 'acceptance-expired';
export type ControlFlag = 'verification-overdue' | 'verified-without-evidence';
export type Confidence = 'low' | 'medium' | 'high';
export type Classification = 'public' | 'internal' | 'confidential' | 'restricted';
export type EvidenceKind = 'document' | 'test-report' | 'scan' | 'configuration' | 'review' | 'other';
export type ControlType = 'preventive' | 'detective' | 'corrective' | 'compensating';
export type ControlCategory =
  | 'identity-access' | 'data-protection' | 'application-network' | 'detection-response'
  | 'secure-development';
export type ControlStatus = 'planned' | 'implemented' | 'verified';
export type SecurityTestType =
  | 'negative-authorization' | 'authentication' | 'input-validation' | 'transport-security'
  | 'configuration-review' | 'resilience' | 'logging-audit' | 'other';
export type SecurityTestStatus = 'draft' | 'ready' | 'obsolete';
export type SecurityTestOutcome = 'passed' | 'failed' | 'not-run';

export type Audit = Schemas['Audit'];

export type StrideMatrix = Schemas['StrideMatrix'];
export type StrideRow = Schemas['StrideRow'];
export type StrideCell = Schemas['StrideCell'];
export type StrideNotApplicableInput = Schemas['StrideNotApplicableInput'];
export type StrideConsideredInput = Schemas['StrideConsideredInput'];
export type StrideWalkthrough = Schemas['StrideWalkthrough'];
export type ImportSource = Schemas['ImportSource'];
export type ImportPreview = Schemas['ImportPreview'];
export type ArchitectureImport = Schemas['ArchitectureImport'];
export type DriftReport = Schemas['DriftReport'];
export type ImportResult = Schemas['ImportResult'];
export type ThreatModelTemplate = Schemas['ThreatModelTemplate'];
export type ManagementView = Schemas['ManagementView'];
export type GateResult = Schemas['GateResult'];
export type SecurityDebtItem = Schemas['SecurityDebtItem'];
export type TemplateInput = Schemas['TemplateInput'];
export type InstantiateResult = Schemas['InstantiateResult'];
export type LinkedSummary = Schemas['LinkedSummary'];
export type ArchitectureTasks = Schemas['ArchitectureTasks'];
export type ArchitectureTask = Schemas['ArchitectureTask'];
export type ComponentTypeInfo = Schemas['ComponentTypeInfo'];
export type ControlPattern = Schemas['ControlPattern'];
export type PatternControl = Schemas['PatternControl'];
export type PatternSuggestion = Schemas['PatternSuggestion'];
export type PatternAccepted = Schemas['PatternAccepted'];
export type StrideWalkFlow = Schemas['StrideWalkFlow'];
export type StrideWalkStep = Schemas['StrideWalkStep'];
export type ThreatPriority = 'high' | 'medium' | 'low';

export type Warning = Schemas['Warning'];

export type ThreatModelMethod = 'tra' | 'stride';
export interface RiskThreshold { level: RiskLevel; min: number; max: number }

export interface ThreatModelInput {
  name: string;
  scope?: string | null;
  objectives?: string | null;
  assumptions?: string | null;
  exclusions?: string | null;
  thresholds?: RiskThreshold[];
  /** Absent keeps the stored value. */
  aiEnabled?: boolean;
  /** `tra` (risk analysis) or `stride` (lighter STRIDE review); absent keeps the stored method (ADR 0049). */
  method?: ThreatModelMethod;
}
export interface ThreatModel extends Audit {
  projectId: string;
  name: string;
  scope: string | null;
  objectives: string | null;
  assumptions: string | null;
  exclusions: string | null;
  thresholds: RiskThreshold[];
  layout: Record<string, unknown> | null;
  layoutVersion: number;
  aiEnabled: boolean;
  method: ThreatModelMethod;
}

/** How an architecture entity or control came into existence. */
export type AiOrigin = 'manual' | 'ai';
export interface Provenance {
  origin?: AiOrigin;
  /** Model id of the LLM when the origin is ai. */
  source?: string | null;
}

export interface ZoneInput {
  name: string;
  description?: string | null;
  kind: ZoneKind;
  trustLevel: number;
}
export type Zone = Audit & Required<ZoneInput> & Provenance;

export interface ArchComponentInput {
  name: string;
  description?: string | null;
  type: ArchComponentType;
  owner?: string | null;
  technology?: string | null;
  criticality?: Criticality | null;
  internetFacing: boolean;
  zoneId?: string | null;
  linkedComponentId?: string | null;
  linkedFeatureId?: string | null;
  linkedThreatModelId?: string | null;
  assetIds: string[];
}
export interface ArchComponent extends Audit, ArchComponentInput, Provenance {
  layer: ArchLayer;
  warnings: Warning[];
}

export interface AssetInput {
  name: string;
  description?: string | null;
  category: AssetCategory;
  owner?: string | null;
  confidentiality?: CiaLevel | null;
  integrity?: CiaLevel | null;
  availability?: CiaLevel | null;
  personalData: boolean;
  classification?: Classification | null;
  dataLocation?: string | null;
  retention?: string | null;
  encryptionAtRest?: TriState;
}
export interface Asset extends Audit, AssetInput, Provenance {
  componentIds: string[];
  flowIds: string[];
  warnings: Warning[];
}

export interface FlowInput {
  sourceId: string;
  targetId: string;
  relationship: FlowRelationship;
  label?: string | null;
  /** A catalogue key (`GET /protocols`) or `custom`; free text is matched by the server. */
  protocol?: string | null;
  protocolText?: string | null;
  port?: number | null;
  protocolVersion?: string | null;
  targetServiceId?: string | null;
  bidirectional: boolean;
  authentication: string;
  encrypted: TriState;
  assetIds: string[];
  dataClassification?: Classification | null;
  authorizationModel?: string | null;
  entryPoint?: boolean;
}
export interface Crossing {
  crosses: boolean;
  direction: 'into-more-trusted' | 'into-less-trusted' | null;
  fromTrust: number | null;
  toTrust: number | null;
}
export interface Flow extends Audit, FlowInput, Provenance {
  crossing: Crossing;
  warnings: Warning[];
}

export type Rating = Schemas['Rating'];
export type ThreatTarget = Schemas['ThreatTarget'];
export type RuleExplanation = Schemas['RuleExplanation'];
export interface ThreatInput {
  title: string;
  category: StrideCategory;
  scenario?: string | null;
  attackerObjective?: string | null;
  preconditions?: string | null;
  consequences?: string | null;
  targets: ThreatTarget[];
  assetIds: string[];
  controlIds: string[];
  status: ThreatStatus;
  dismissReason?: string | null;
  inherent?: Rating | null;
  current?: Rating | null;
  residual?: Rating | null;
  threatSource?: string | null;
  detection?: string | null;
  existingMitigations?: string | null;
  confidence?: Confidence | null;
  treatment: RiskTreatment;
  /** Set by hand; used by a STRIDE review instead of a rating (ADR 0050). */
  priority?: ThreatPriority | null;
  /** The goal this threat is a way to reach (attack tree, ADR 0061). */
  parentId?: string | null;
  childOperator?: ChildOperator;
  riskOwner?: string | null;
  dueDate?: string | null;
  acceptanceRationale?: string | null;
  acceptedBy?: string | null;
  acceptanceExpires?: string | null;
}
export interface Threat extends Audit, ThreatInput {
  displayId: string;
  origin: 'manual' | 'rule' | 'ai';
  source?: string | null;
  explanation: RuleExplanation | null;
  inherentScore: number | null;
  currentScore: number | null;
  inherentLevel: RiskLevel | null;
  currentLevel: RiskLevel | null;
  residualScore: number | null;
  residualLevel: RiskLevel | null;
  acceptedOn: string | null;
  /** An accepted threat whose acceptance lapsed reads as open. */
  effectiveStatus: ThreatStatus;
  affectedBoundaries: Crossing[];
  flags: ThreatFlag[];
  residualFacts: string[];
  /** Feature test cases that cover this threat (ADR 0016). */
  testCaseIds?: string[];
}

/** A page of the server-side threat table (ADR 0047). */
export interface ThreatPage {
  items: Threat[];
  nextCursor?: string | null;
  /** Threats that match the filters. */
  total: number;
}
export type ProtocolInfo = Schemas['ProtocolInfo'];
export type ProtocolCatalogue = Schemas['ProtocolCatalogue'];
export type ServiceExposure = Schemas['ServiceExposure'];
export type ServicePurpose = Schemas['ServicePurpose'];
export type AttackSurface = Schemas['AttackSurface'];
export type SurfaceEntry = Schemas['SurfaceEntry'];
export interface ServiceInput {
  componentId: string;
  name: string;
  protocol?: string | null;
  protocolText?: string | null;
  port?: number | null;
  exposure: ServiceExposure;
  authentication: string;
  purpose: ServicePurpose;
}
export interface Service extends Audit, ServiceInput {}
export type ChildOperator = Schemas['ChildOperator'];
export type AttackTrees = Schemas['AttackTrees'];
export type AttackTreeNode = Schemas['AttackTreeNode'];
export type ThreatGroupBy = Schemas['ThreatGroups']['by'] & (
  'status' | 'category' | 'origin' | 'currentLevel' | 'inherentLevel' | 'treatment' | 'priority' | 'owner');
export type ThreatGroups = Schemas['ThreatGroups'];
export type ThreatGroup = ThreatGroups['groups'][number];

export interface ControlInput {
  name: string;
  description?: string | null;
  type: ControlType;
  category: ControlCategory;
  status: ControlStatus;
  owner?: string | null;
  acceptanceCriteria?: string | null;
  reviewBy?: string | null;
  componentIds: string[];
  threatIds: string[];
}
export interface Control extends Audit, ControlInput, Provenance {
  displayId: string;
  verifiedAt: string | null;
  securityTestIds: string[];
  evidenceCount: number;
  flags: ControlFlag[];
}

export type EvidenceInput = Schemas['EvidenceInput'];
export type Evidence = Schemas['Evidence'];

export type BaselineInput = Schemas['BaselineInput'];
export type ChangeLog = Schemas['ChangeLog'];
export type TmComment = Schemas['Comment'];
export type CommentTargetKind = Schemas['CommentTargetKind'];
export type CommentPatch = Schemas['CommentPatch'];
export type ChangeItem = Schemas['ChangeItem'];
export interface Baseline {
  id: string;
  name: string;
  note: string | null;
  createdAt: string;
  createdBy: string | null;
  threatCount: number;
  controlCount: number;
  schemaVersion: number;
  /** Marks the baseline as a release (ADR 0062). */
  releaseLabel?: string | null;
}
export interface ReleaseSummary {
  release?: Baseline | null;
  comparison?: BaselineComparison | null;
}
export interface ThreatModelSnapshot {
  threatModel: ThreatModel;
  zones: Zone[];
  components: ArchComponent[];
  assets: Asset[];
  flows: Flow[];
  threats: Threat[];
  controls: Control[];
  securityTests: SecurityTest[];
  evidence: Evidence[];
}
export interface BaselineDetail extends Baseline { snapshot: ThreatModelSnapshot }
export interface ComparedThreat {
  id: string;
  displayId: string;
  title: string;
  changes: { field: string; before: string | null; after: string | null }[];
}
export interface BaselineComparison {
  added: ComparedThreat[];
  removed: ComparedThreat[];
  changed: ComparedThreat[];
  controlsChanged: { id: string; displayId: string; before: string; after: string }[];
  levelsBaseline: Record<string, number>;
  levelsLive: Record<string, number>;
}

export type SecurityTestStep = Schemas['SecurityTestStep'];
export interface SecurityTestInput {
  title: string;
  objective?: string | null;
  preconditions: string[];
  steps: SecurityTestStep[];
  type: SecurityTestType;
  status: SecurityTestStatus;
  threatIds: string[];
  controlIds: string[];
}
export interface SecurityTestResult {
  id: string;
  securityTestId: string;
  outcome: SecurityTestOutcome;
  note: string | null;
  executedAt: string;
}
export interface SecurityTest extends Audit, SecurityTestInput {
  displayId: string;
  origin: 'manual' | 'generated' | 'ai';
  source?: string | null;
  templateId: string | null;
  templateVersion: number | null;
  stale: string | null;
  lastResult: SecurityTestResult | null;
  /** The feature test case this test was converted into; it is then obsolete. */
  convertedToTestCaseId?: string | null;
}

export type MatrixCell = Schemas['MatrixCell'];
export interface RefLabel { id: string; label: string }
export interface ThreatModelSummary {
  components: number;
  assets: number;
  flows: number;
  crossings: number;
  threatsByStatus: Record<string, number>;
  openByLevel: Record<string, number>;
  inherentMatrix: MatrixCell[];
  currentMatrix: MatrixCell[];
  controlsVerifiedRatio: number | null;
  threatsWithoutControl: RefLabel[];
  controlsWithoutTest: RefLabel[];
  warningCount: number;
  overdueCount: number;
  residualMatrix: MatrixCell[];
  completeness: CompletenessFinding[];
  expiringAcceptances: RefLabel[];
  expiredAcceptances: number;
  verificationOverdue: number;
  /** Open and accepted threats with at least one covering feature test case. */
  threatsCoveredByTestCases?: number;
}
export interface CompletenessFinding {
  code: string;
  message: string;
  entityKind: string;
  entityId: string;
}

export type TmProposalKind =
  | 'tm-architecture' | 'tm-threats' | 'tm-ratings' | 'tm-controls' | 'tm-security-tests' | 'tm-review';
export type ProposalStatus = 'pending' | 'accepted' | 'rejected';
export interface TmProposalRequest {
  kind: TmProposalKind;
  prompt?: string;
  targetIds?: string[];
  count?: number;
  previewContext?: boolean;
}
export interface TmContextPreview {
  context: string;
  truncated: boolean;
  provider: string;
  endpointHost: string | null;
}
export interface TmProposal {
  id: string;
  threatModelId: string;
  kind: TmProposalKind;
  status: ProposalStatus;
  payload: Record<string, unknown>;
  rationale: string | null;
  source: string | null;
  promptVersion: string | null;
  targetIds: string[];
  resultingEntityIds: string[];
  rejectReason: string | null;
  createdAt: string;
}
export interface TmJob {
  id: string;
  status: 'queued' | 'running' | 'succeeded' | 'failed';
  proposalIds?: string[];
  error?: { detail?: string };
}

export interface SuggestThreatsResult { rulesetVersion: number; created: Threat[]; skipped: number }
export interface GenerateSecurityTestsResult { created: SecurityTest[]; skipped: number }

/** Collections under `/threat-models/{id}` with plain CRUD. */
export interface Collections {
  zones: { input: ZoneInput; item: Zone };
  components: { input: ArchComponentInput; item: ArchComponent };
  assets: { input: AssetInput; item: Asset };
  flows: { input: FlowInput; item: Flow };
  services: { input: ServiceInput; item: Service };
  threats: { input: ThreatInput; item: Threat };
  controls: { input: ControlInput; item: Control };
  'security-tests': { input: SecurityTestInput; item: SecurityTest };
}
export type CollectionName = keyof Collections;

/** Collections the server pages (`{ items, nextCursor }`); the others are plain arrays. */
const PAGED_COLLECTIONS: ReadonlySet<string> = new Set(['threats', 'controls', 'security-tests']);

@Injectable({ providedIn: 'root' })
export class ThreatModelApi {
  private readonly api = inject(ApiClient);

  ofProject(projectId: string): Promise<ThreatModel> {
    return this.api.get<ThreatModel>(`/projects/${projectId}/threat-model`);
  }

  create(projectId: string, input: ThreatModelInput): Promise<ThreatModel> {
    return this.api.post<ThreatModel>(`/projects/${projectId}/threat-model`, input);
  }

  update(id: string, version: number, input: ThreatModelInput): Promise<ThreatModel> {
    return this.api.put<ThreatModel>(`/threat-models/${id}`, input, { version });
  }

  saveLayout(id: string, layoutVersion: number, layout: Record<string, unknown> | null): Promise<{ layoutVersion: number }> {
    return this.api.put<{ layoutVersion: number }>(
      `/threat-models/${id}/layout`, layout, { version: layoutVersion });
  }

  /** Reads a source into a proposal; nothing is saved (ADR 0056). */
  importPreview(id: string, source: ImportSource): Promise<ImportPreview> {
    return this.api.post<ImportPreview>(`/threat-models/${id}/imports/preview`, source);
  }

  /** Compares a source with the model and keeps the findings (ADR 0057). */
  driftCompare(id: string, source: ImportSource): Promise<DriftReport> {
    return this.api.post<DriftReport>(`/threat-models/${id}/drift`, source);
  }

  /** The last comparison; null when none was made. */
  async driftLast(id: string): Promise<DriftReport | null> {
    try {
      return await this.api.get<DriftReport>(`/threat-models/${id}/drift`);
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) return null;
      throw e;
    }
  }

  /** The last release baseline and what changed since (ADR 0062). */
  releaseSummary(id: string): Promise<ReleaseSummary> {
    return this.api.get<ReleaseSummary>(`/threat-models/${id}/release-summary`);
  }

  changes(id: string): Promise<ChangeLog> {
    return this.api.get<ChangeLog>(`/threat-models/${id}/changes`);
  }

  comments(id: string, kind: CommentTargetKind, targetId: string): Promise<TmComment[]> {
    return this.api.get<TmComment[]>(`/threat-models/${id}/comments?targetKind=${kind}&targetId=${targetId}`);
  }

  addComment(id: string, input: { targetKind: CommentTargetKind; targetId: string; body: string; assignee?: string | null }): Promise<TmComment> {
    return this.api.post<TmComment>(`/threat-models/${id}/comments`, input);
  }

  patchComment(id: string, commentId: string, patch: CommentPatch): Promise<TmComment> {
    return this.api.patch<TmComment>(`/threat-models/${id}/comments/${commentId}`, patch);
  }

  deleteComment(id: string, commentId: string): Promise<void> {
    return this.api.delete(`/threat-models/${id}/comments/${commentId}`);
  }

  protocols(): Promise<ProtocolCatalogue> {
    return this.api.get<ProtocolCatalogue>('/protocols');
  }

  attackSurface(id: string): Promise<AttackSurface> {
    return this.api.get<AttackSurface>(`/threat-models/${id}/attack-surface`);
  }

  attackTrees(id: string): Promise<AttackTrees> {
    return this.api.get<AttackTrees>(`/threat-models/${id}/attack-trees`);
  }

  management(id: string): Promise<ManagementView> {
    return this.api.get<ManagementView>(`/threat-models/${id}/management`);
  }

  gate(id: string, level: RiskLevel): Promise<GateResult> {
    return this.api.get<GateResult>(`/threat-models/${id}/gate?level=${level}`);
  }

  securityDebt(id: string): Promise<SecurityDebtItem[]> {
    return this.api.get<SecurityDebtItem[]>(`/threat-models/${id}/security-debt`);
  }

  templates(): Promise<ThreatModelTemplate[]> {
    return this.api.get<ThreatModelTemplate[]>('/threat-model-templates');
  }

  saveTemplate(input: TemplateInput): Promise<ThreatModelTemplate> {
    return this.api.post<ThreatModelTemplate>('/threat-model-templates', input);
  }

  deleteTemplate(id: string): Promise<void> {
    return this.api.delete(`/threat-model-templates/${id}`);
  }

  /** Adds a template's zones, components, flows and controls to a threat model (ADR 0058). */
  instantiateTemplate(id: string, templateId: string): Promise<InstantiateResult> {
    return this.api.post<InstantiateResult>(`/threat-models/${id}/templates/${templateId}/instantiate`, {});
  }

  linkedSummaries(id: string): Promise<LinkedSummary[]> {
    return this.api.get<LinkedSummary[]>(`/threat-models/${id}/linked-summaries`);
  }

  importAccept(id: string, proposal: ArchitectureImport): Promise<ImportResult> {
    return this.api.post<ImportResult>(`/threat-models/${id}/imports/accept`, proposal);
  }

  /** Architecture tasks, computed from the rules (ADR 0055). */
  tasks(id: string): Promise<ArchitectureTasks> {
    return this.api.get<ArchitectureTasks>(`/threat-models/${id}/tasks`);
  }

  dismissTask(id: string, ruleId: string, componentId: string, reason: string): Promise<void> {
    return this.api.put<void>(`/threat-models/${id}/tasks/${ruleId}/${componentId}`, { reason });
  }

  reopenTask(id: string, ruleId: string, componentId: string): Promise<void> {
    return this.api.delete<void>(`/threat-models/${id}/tasks/${ruleId}/${componentId}`);
  }

  /** The component type palette, optionally searched. */
  componentTypes(q = ''): Promise<ComponentTypeInfo[]> {
    return this.api.get<ComponentTypeInfo[]>(q ? `/component-types?q=${encodeURIComponent(q)}` : '/component-types');
  }

  /** Built-in control patterns (ADR 0054). */
  controlPatterns(): Promise<ControlPattern[]> {
    return this.api.get<ControlPattern[]>('/control-patterns');
  }

  /** Controls created from a pattern and where they sit. */
  patternControls(id: string): Promise<PatternControl[]> {
    return this.api.get<PatternControl[]>(`/threat-models/${id}/pattern-controls`);
  }

  patternSuggestions(id: string, componentId: string): Promise<PatternSuggestion[]> {
    return this.api.get<PatternSuggestion[]>(`/threat-models/${id}/components/${componentId}/pattern-suggestions`);
  }

  acceptPattern(id: string, componentId: string, patternKey: string, threatId: string): Promise<PatternAccepted> {
    return this.api.post<PatternAccepted>(
      `/threat-models/${id}/components/${componentId}/pattern-suggestions/accept`, { patternKey, threatId });
  }

  strideMatrix(id: string): Promise<StrideMatrix> {
    return this.api.get<StrideMatrix>(`/threat-models/${id}/stride-matrix`);
  }

  strideNotApplicable(id: string, input: StrideNotApplicableInput): Promise<{ id: string }> {
    return this.api.post<{ id: string }>(`/threat-models/${id}/stride-matrix/not-applicable`, input);
  }

  strideWalkthrough(id: string): Promise<StrideWalkthrough> {
    return this.api.get<StrideWalkthrough>(`/threat-models/${id}/stride-walkthrough`);
  }

  strideConsidered(id: string, input: StrideConsideredInput): Promise<{ id: string }> {
    return this.api.post<{ id: string }>(`/threat-models/${id}/stride-matrix/considered`, input);
  }

  removeStrideConsidered(id: string, decisionId: string): Promise<void> {
    return this.api.delete<void>(`/threat-models/${id}/stride-matrix/considered/${decisionId}`);
  }

  removeStrideNotApplicable(id: string, decisionId: string): Promise<void> {
    return this.api.delete<void>(`/threat-models/${id}/stride-matrix/not-applicable/${decisionId}`);
  }

  deleteModel(id: string): Promise<void> {
    return this.api.delete<void>(`/threat-models/${id}`);
  }

  summary(id: string): Promise<ThreatModelSummary> {
    return this.api.get<ThreatModelSummary>(`/threat-models/${id}/summary`);
  }

  /**
   * A collection in full. Threats, controls and security tests are paged by the server (ADR 0027):
   * the pages are followed to the end; the other collections come as one array.
   */
  async list<C extends CollectionName>(id: string, c: C): Promise<Collections[C]['item'][]> {
    const url = `/threat-models/${id}/${c}`;
    if (!PAGED_COLLECTIONS.has(c)) {
      return this.api.get<Collections[C]['item'][]>(url);
    }
    return this.allPages<Collections[C]['item']>(url);
  }

  /**
   * One page of threats, filtered and sorted by the server (ADR 0047). `params` are the query
   * parameters of `GET /threat-models/{id}/threats` (`offset`, `limit`, `sort`, filters).
   */
  threatPage(id: string, params: Record<string, string>): Promise<ThreatPage> {
    return this.api.get<ThreatPage>(`/threat-models/${id}/threats`, { params });
  }

  /** How many threats match the filters per value of `by` (ADR 0047). */
  threatGroups(id: string, by: ThreatGroupBy, params: Record<string, string>): Promise<ThreatGroups> {
    return this.api.get<ThreatGroups>(`/threat-models/${id}/threats/groups`, { params: { ...params, by } });
  }

  /** Follows `nextCursor` until the last page. */
  private allPages<T>(path: string, params: Record<string, string> = {}): Promise<T[]> {
    return this.api.allPages<T>(path, { params, limit: 500 });
  }

  createItem<C extends CollectionName>(id: string, c: C, input: Collections[C]['input']): Promise<Collections[C]['item']> {
    return this.api.post<Collections[C]['item']>(`/threat-models/${id}/${c}`, input);
  }

  updateItem<C extends CollectionName>(
    id: string, c: C, itemId: string, version: number, input: Collections[C]['input'],
  ): Promise<Collections[C]['item']> {
    return this.api.put<Collections[C]['item']>(
      `/threat-models/${id}/${c}/${itemId}`, input, { version });
  }

  deleteItem(id: string, c: CollectionName, itemId: string): Promise<void> {
    return this.api.delete<void>(`/threat-models/${id}/${c}/${itemId}`);
  }

  suggestThreats(id: string): Promise<SuggestThreatsResult> {
    return this.api.post<SuggestThreatsResult>(`/threat-models/${id}/threats/suggest`, {});
  }

  bulkThreatStatus(id: string, ids: string[], status: 'open' | 'dismissed', reason?: string): Promise<Threat[]> {
    return this.api.post<Threat[]>(
      `/threat-models/${id}/threats/bulk-status`, { ids, status, reason });
  }

  generateTests(id: string, threatIds?: string[]): Promise<GenerateSecurityTestsResult> {
    return this.api.post<GenerateSecurityTestsResult>(
      `/threat-models/${id}/security-tests/generate`, threatIds ? { threatIds } : {});
  }

  /** Copies a security test into a feature test case covering its threats (ADR 0016). */
  convertTest(id: string, testId: string, featureId: string, modelId?: string): Promise<TestCase> {
    return this.api.post<TestCase>(
      `/threat-models/${id}/security-tests/${testId}/convert`,
      modelId ? { featureId, modelId } : { featureId });
  }

  bulkTestStatus(id: string, ids: string[], status: SecurityTestStatus): Promise<SecurityTest[]> {
    return this.api.post<SecurityTest[]>(
      `/threat-models/${id}/security-tests/bulk-status`, { ids, status });
  }

  tmProposals(id: string, status?: ProposalStatus): Promise<TmProposal[]> {
    return this.allPages<TmProposal>(
      `/threat-models/${id}/ai/proposals`, status ? { status } : {});
  }

  /** Starts a job (202), or returns the context that would be sent when `previewContext` is set. */
  tmRequest(id: string, req: TmProposalRequest): Promise<TmJob | TmContextPreview> {
    return this.api.post<TmJob | TmContextPreview>(`/threat-models/${id}/ai/proposals`, req);
  }

  tmGetProposal(id: string, proposalId: string): Promise<TmProposal> {
    return this.api.get<TmProposal>(`/threat-models/${id}/ai/proposals/${proposalId}`);
  }

  tmAccept(id: string, proposalId: string, payload?: unknown): Promise<TmProposal> {
    return this.api.post<TmProposal>(
      `/threat-models/${id}/ai/proposals/${proposalId}/accept`, payload === undefined ? {} : { payload });
  }

  tmReject(id: string, proposalId: string, reason?: string): Promise<TmProposal> {
    return this.api.post<TmProposal>(
      `/threat-models/${id}/ai/proposals/${proposalId}/reject`, reason ? { reason } : {});
  }

  getJob(jobId: string): Promise<TmJob> {
    return this.api.get<TmJob>(`/jobs/${jobId}`);
  }

  /** Polls a job until it finishes or `timeoutMs` has passed. */
  async awaitJob(jobId: string, timeoutMs = 180_000, pollMs = 1_200): Promise<TmJob> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const job = await this.getJob(jobId);
      if (job.status === 'succeeded' || job.status === 'failed') return job;
      if (Date.now() > deadline) {
        return { id: jobId, status: 'failed', error: { detail: 'The AI job did not finish in time.' } };
      }
      await new Promise(r => setTimeout(r, pollMs));
    }
  }

  controlEvidence(id: string, controlId: string): Promise<Evidence[]> {
    return this.api.get<Evidence[]>(`/threat-models/${id}/controls/${controlId}/evidence`);
  }

  addControlEvidence(id: string, controlId: string, input: EvidenceInput): Promise<Evidence> {
    return this.api.post<Evidence>(`/threat-models/${id}/controls/${controlId}/evidence`, input);
  }

  resultEvidence(id: string, testId: string, resultId: string): Promise<Evidence[]> {
    return this.api.get<Evidence[]>(
      `/threat-models/${id}/security-tests/${testId}/results/${resultId}/evidence`);
  }

  addResultEvidence(id: string, testId: string, resultId: string, input: EvidenceInput): Promise<Evidence> {
    return this.api.post<Evidence>(
      `/threat-models/${id}/security-tests/${testId}/results/${resultId}/evidence`, input);
  }

  deleteEvidence(id: string, evidenceId: string): Promise<void> {
    return this.api.delete<void>(`/threat-models/${id}/evidence/${evidenceId}`);
  }

  baselines(id: string): Promise<Baseline[]> {
    return this.api.get<Baseline[]>(`/threat-models/${id}/baselines`);
  }

  createBaseline(id: string, input: BaselineInput): Promise<Baseline> {
    return this.api.post<Baseline>(`/threat-models/${id}/baselines`, input);
  }

  baseline(id: string, baselineId: string): Promise<BaselineDetail> {
    return this.api.get<BaselineDetail>(`/threat-models/${id}/baselines/${baselineId}`);
  }

  deleteBaseline(id: string, baselineId: string): Promise<void> {
    return this.api.delete<void>(`/threat-models/${id}/baselines/${baselineId}`);
  }

  compareBaseline(id: string, baselineId: string): Promise<BaselineComparison> {
    return this.api.get<BaselineComparison>(
      `/threat-models/${id}/baselines/${baselineId}/compare`);
  }

  recordResult(
    id: string, testId: string, input: { outcome: SecurityTestOutcome; note?: string; executedAt?: string },
  ): Promise<SecurityTestResult> {
    return this.api.post<SecurityTestResult>(
      `/threat-models/${id}/security-tests/${testId}/results`, input);
  }
}
