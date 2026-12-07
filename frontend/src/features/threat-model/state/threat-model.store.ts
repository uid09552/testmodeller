import { computed, inject, Injectable, signal } from '@angular/core';
import { ApiError } from '../../../core/api/api-error';
import { ThreatModelIndex } from './threat-model-index';
import {
  ArchComponent, Asset, ProtocolInfo, Service, Baseline, BaselineComparison, BaselineDetail, BaselineInput, CollectionName, Collections, Control, Flow, SecurityTest, Threat,
  Evidence, EvidenceInput, TmContextPreview, TmJob, TmProposal, TmProposalKind, ThreatModel, ThreatModelApi, ThreatModelMethod, ArchitectureImport, ImportResult, InstantiateResult, ArchitectureTasks, PatternControl, PatternAccepted, StrideMatrix, StrideNotApplicableInput, StrideConsideredInput, StrideWalkthrough, ThreatModelInput, ThreatModelSummary, Zone,
} from '../../../core/api/threat-model-api';

/** What a reader is told when someone else saved first (412). */
export const CONFLICT_MESSAGE = 'Someone else changed this in the meantime. Reload and try again.';

/** A user-facing message for a failed request. */
export function errorMessage(e: unknown): string {
  if (e instanceof ApiError && e.status === 412) return CONFLICT_MESSAGE;
  return e instanceof Error ? e.message : String(e);
}

/**
 * State of one project's threat model, provided by the workspace page.
 *
 * Every write is followed by a reload of the threat model: one change can alter
 * computed fields elsewhere (a zone move changes crossings, a control link
 * changes a threat's flags), and the server is the only place that computes
 * them (ADR 0011).
 */
@Injectable()
export class ThreatModelStore {
  private readonly api = inject(ThreatModelApi);
  private readonly index = inject(ThreatModelIndex);

  readonly projectId = signal<string | null>(null);
  readonly model = signal<ThreatModel | null>(null);
  /** The project has no threat model yet. */
  readonly missing = signal(false);
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);

  readonly zones = signal<Zone[]>([]);
  readonly components = signal<ArchComponent[]>([]);
  readonly assets = signal<Asset[]>([]);
  readonly flows = signal<Flow[]>([]);
  /** Services the components expose (ADR 0066). */
  readonly services = signal<Service[]>([]);
  /** The protocol catalogue (ADR 0065), read once. */
  readonly protocols = signal<ProtocolInfo[]>([]);
  readonly threats = signal<Threat[]>([]);
  readonly controls = signal<Control[]>([]);
  readonly tests = signal<SecurityTest[]>([]);
  readonly summary = signal<ThreatModelSummary | null>(null);
  readonly baselines = signal<Baseline[]>([]);
  /** The STRIDE matrix; read only while the threat model's method is STRIDE (ADR 0049). */
  /** Architecture tasks of the rules, read with the architecture (ADR 0055). */
  readonly tasks = signal<ArchitectureTasks | null>(null);
  /** Controls created from a pattern, for the diagram marker (ADR 0054). */
  readonly patternControls = signal<PatternControl[]>([]);
  readonly strideMatrix = signal<StrideMatrix | null>(null);
  /** The STRIDE walkthrough of the data flows; read together with the matrix (ADR 0050). */
  readonly strideWalk = signal<StrideWalkthrough | null>(null);
  /** Pending AI proposals of this threat model; they are not part of any count. */
  readonly proposals = signal<TmProposal[]>([]);
  readonly aiEnabled = computed(() => this.model()?.aiEnabled ?? false);

  readonly id = computed(() => this.model()?.id ?? null);
  private generation = 0;

  /** Loads the threat model of a project; none is created. */
  async load(projectId: string): Promise<void> {
    const gen = ++this.generation;
    this.projectId.set(projectId);
    this.loading.set(true);
    this.error.set(null);
    try {
      const model = await this.api.ofProject(projectId);
      if (gen !== this.generation) return;
      this.model.set(model);
      this.missing.set(false);
      this.index.set(projectId, { id: model.id, name: model.name });
      await this.refresh(gen);
    } catch (e) {
      if (gen !== this.generation) return;
      this.clear();
      if (e instanceof ApiError && e.status === 404) {
        this.missing.set(true);
        this.index.set(projectId, null);
      } else {
        this.error.set(errorMessage(e));
      }
    } finally {
      if (gen === this.generation) this.loading.set(false);
    }
  }

  private clear(): void {
    this.model.set(null);
    this.zones.set([]);
    this.components.set([]);
    this.assets.set([]);
    this.flows.set([]);
    this.services.set([]);
    this.threats.set([]);
    this.controls.set([]);
    this.tests.set([]);
    this.summary.set(null);
    this.baselines.set([]);
    this.proposals.set([]);
    this.strideMatrix.set(null);
    this.strideWalk.set(null);
    this.patternControls.set([]);
    this.tasks.set(null);
  }

  /** Creates what an import proposal lists (ADR 0056) and reloads. */
  importArchitecture(proposal: ArchitectureImport): Promise<ImportResult> {
    return this.write(id => this.api.importAccept(id, proposal));
  }

  /** Adds a template to this model (ADR 0058) and reloads. */
  useTemplate(templateId: string): Promise<InstantiateResult> {
    return this.write(id => this.api.instantiateTemplate(id, templateId));
  }

  /** Dismisses an architecture task with a reason, or (no reason) takes the dismissal back. */
  dismissTask(ruleId: string, componentId: string, reason: string | null): Promise<void> {
    return this.write(id => reason === null
      ? this.api.reopenTask(id, ruleId, componentId)
      : this.api.dismissTask(id, ruleId, componentId, reason));
  }

  /** Links one threat to the control of a pattern on a component; the first call creates the control (ADR 0054). */
  acceptPattern(componentId: string, patternKey: string, threatId: string): Promise<PatternAccepted> {
    return this.write(id => this.api.acceptPattern(id, componentId, patternKey, threatId));
  }

  /** Reloads every collection and the summary. */
  async refresh(gen = this.generation): Promise<void> {
    const id = this.id();
    if (!id) return;
    const [model, zones, components, assets, flows, services, threats, controls, tests, summary, baselines, proposals] = await Promise.all([
      this.api.ofProject(this.projectId()!),
      this.api.list(id, 'zones'),
      this.api.list(id, 'components'),
      this.api.list(id, 'assets'),
      this.api.list(id, 'flows'),
      this.api.list(id, 'services'),
      this.api.list(id, 'threats'),
      this.api.list(id, 'controls'),
      this.api.list(id, 'security-tests'),
      this.api.summary(id),
      this.api.baselines(id),
      this.api.tmProposals(id, 'pending'),
    ]);
    if (gen !== this.generation) return;
    this.model.set(model);
    this.index.set(this.projectId()!, { id: model.id, name: model.name });
    this.zones.set(zones);
    this.components.set(components);
    this.assets.set(assets);
    this.flows.set(flows);
    this.services.set(services);
    if (this.protocols().length === 0) void this.api.protocols().then(c => this.protocols.set(c.protocols)).catch(() => undefined);
    this.threats.set(threats);
    this.controls.set(controls);
    this.tests.set(tests);
    this.summary.set(summary);
    this.baselines.set(baselines);
    this.proposals.set(proposals);
    const stride = model.method === 'stride';
    const [matrix, walk, marks, tasks] = await Promise.all([
      stride ? this.api.strideMatrix(id) : null,
      stride ? this.api.strideWalkthrough(id) : null,
      this.api.patternControls(id),
      this.api.tasks(id),
    ]);
    if (gen === this.generation) {
      this.patternControls.set(marks);
      this.tasks.set(tasks);
      this.strideMatrix.set(matrix);
      this.strideWalk.set(walk);
    }
  }

  /** Runs a write, reloads, and reports failure in `error` as well as by rethrowing. */
  private async write<T>(op: (id: string) => Promise<T>): Promise<T> {
    const id = this.id();
    if (!id) throw new Error('No threat model is loaded');
    this.error.set(null);
    try {
      const result = await op(id);
      await this.refresh();
      return result;
    } catch (e) {
      this.error.set(errorMessage(e));
      throw e;
    }
  }

  /** Creates the project's threat model. */
  async create(name: string, method?: ThreatModelMethod): Promise<void> {
    const projectId = this.projectId();
    if (!projectId) return;
    this.error.set(null);
    try {
      const created = await this.api.create(projectId, method ? { name, method } : { name });
      this.model.set(created);
      this.index.set(projectId, { id: created.id, name: created.name });
      this.missing.set(false);
      await this.refresh();
    } catch (e) {
      this.error.set(errorMessage(e));
    }
  }

  /** Decides that a category does not apply to an element; the matrix is read again. */
  notApplicable(input: StrideNotApplicableInput): Promise<unknown> {
    return this.write(id => this.api.strideNotApplicable(id, input));
  }

  /** Records that a cell was walked through and no threat was found. */
  considered(input: StrideConsideredInput): Promise<unknown> {
    return this.write(id => this.api.strideConsidered(id, input));
  }

  /** Takes a "not applicable" or "considered" decision back. */
  considerAgain(decisionId: string): Promise<unknown> {
    return this.write(id => this.api.removeStrideNotApplicable(id, decisionId));
  }

  saveModel(input: ThreatModelInput): Promise<ThreatModel> {
    return this.write(id => this.api.update(id, this.model()!.version, input));
  }

  /** Creates or replaces an item; `existing` decides which. */
  save<C extends CollectionName>(
    c: C, input: Collections[C]['input'], existing?: { id: string; version: number },
  ): Promise<Collections[C]['item']> {
    return this.write(id => existing
      ? this.api.updateItem(id, c, existing.id, existing.version, input)
      : this.api.createItem(id, c, input));
  }

  remove(c: CollectionName, itemId: string): Promise<void> {
    return this.write(id => this.api.deleteItem(id, c, itemId));
  }

  suggestThreats() {
    return this.write(id => this.api.suggestThreats(id));
  }

  bulkThreatStatus(ids: string[], status: 'open' | 'dismissed', reason?: string) {
    return this.write(id => this.api.bulkThreatStatus(id, ids, status, reason));
  }

  generateTests(threatIds?: string[]) {
    return this.write(id => this.api.generateTests(id, threatIds));
  }

  bulkTestStatus(ids: string[], status: SecurityTest['status']) {
    return this.write(id => this.api.bulkTestStatus(id, ids, status));
  }

  // ── AI assistance (FR-085 to FR-089) ─────────────────────────────────

  /** Turns AI assistance on or off for this threat model. */
  setAiEnabled(on: boolean): Promise<ThreatModel> {
    const m = this.model()!;
    return this.write(id => this.api.update(id, m.version, {
      name: m.name, scope: m.scope, objectives: m.objectives, assumptions: m.assumptions,
      exclusions: m.exclusions, thresholds: m.thresholds, aiEnabled: on,
    }));
  }

  /** The context a request would send, and where it would go. No provider is called. */
  async previewContext(kind: TmProposalKind, targetIds: string[] = []): Promise<TmContextPreview> {
    const r = await this.api.tmRequest(this.id()!, { kind, targetIds, previewContext: true });
    return r as TmContextPreview;
  }

  /**
   * Asks for proposals and waits for the job. Resolves with the new proposals;
   * a failed job rejects with the reason the server gave.
   */
  async requestProposals(
    kind: TmProposalKind, prompt: string, targetIds: string[],
  ): Promise<TmProposal[]> {
    const id = this.id()!;
    const started = await this.api.tmRequest(id, { kind, prompt: prompt || undefined, targetIds }) as TmJob;
    const job = await this.api.awaitJob(started.id);
    if (job.status === 'failed') throw new Error(job.error?.detail ?? 'The AI job failed.');
    const found = await Promise.all((job.proposalIds ?? []).map(p => this.api.tmGetProposal(id, p)));
    this.proposals.update(list => [...found, ...list]);
    return found;
  }

  /**
   * Asks the assistant for threats of the protocol of one flow or service (issue #116). The proposals wait in the AI
   * panel; nothing is saved until one is accepted (AGENTS.md rule 8).
   */
  proposeThreatsForProtocol(targetId: string, protocolName: string): Promise<TmProposal[]> {
    return this.requestProposals('tm-threats',
      `Propose threats typical of the protocol ${protocolName} and its version for the targeted flow or service. Name the protocol fact in the rationale.`,
      [targetId]);
  }

  /**
   * Accepts a proposal, with an edited payload if given. The workspace is
   * reloaded afterwards, so what was created shows up everywhere.
   */
  async acceptProposal(proposalId: string, payload?: unknown): Promise<TmProposal> {
    return this.write(id => this.api.tmAccept(id, proposalId, payload));
  }

  rejectProposal(proposalId: string, reason?: string): Promise<TmProposal> {
    return this.write(id => this.api.tmReject(id, proposalId, reason));
  }

  /** Evidence is read on demand: it is only shown for the control being edited. */
  controlEvidence(controlId: string): Promise<Evidence[]> {
    return this.api.controlEvidence(this.id()!, controlId);
  }

  addControlEvidence(controlId: string, input: EvidenceInput) {
    return this.write(id => this.api.addControlEvidence(id, controlId, input));
  }

  deleteEvidence(evidenceId: string) {
    return this.write(id => this.api.deleteEvidence(id, evidenceId));
  }

  createBaseline(input: BaselineInput) {
    return this.write(id => this.api.createBaseline(id, input));
  }

  deleteBaseline(baselineId: string) {
    return this.write(id => this.api.deleteBaseline(id, baselineId));
  }

  baseline(baselineId: string): Promise<BaselineDetail> {
    return this.api.baseline(this.id()!, baselineId);
  }

  compareBaseline(baselineId: string): Promise<BaselineComparison> {
    return this.api.compareBaseline(this.id()!, baselineId);
  }

  recordResult(testId: string, outcome: 'passed' | 'failed' | 'not-run', note?: string, executedAt?: string) {
    return this.write(id => this.api.recordResult(id, testId, { outcome, note, executedAt }));
  }

  /** Saves the diagram layout; a newer layout from elsewhere wins (412 → reload). */
  async saveLayout(layout: Record<string, unknown>): Promise<void> {
    const m = this.model();
    if (!m) return;
    try {
      const { layoutVersion } = await this.api.saveLayout(m.id, m.layoutVersion, layout);
      this.model.update(x => x ? { ...x, layout, layoutVersion } : x);
    } catch (e) {
      this.error.set(errorMessage(e));
      if (e instanceof ApiError && e.status === 412) await this.refresh();
    }
  }
}
