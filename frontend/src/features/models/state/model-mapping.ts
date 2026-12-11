/**
 * Between the editor's model and the contract's (ADR 0008).
 *
 * The contract holds the graph (states, transitions, positions, guards and
 * actions, variables), the model's name, description and status, and test
 * cases assigned to states. What the graph cannot express — shapes, colours,
 * sizes, groups, edge curves and connector dots, the `decision` kind, test
 * display numbers — travels in the model's opaque `layout` (ADR 0010, see
 * `layout-doc.ts`). Only the three-way status (`review`) is still not stored.
 * Variables are not edited here but are sent back unchanged.
 *
 * Pure, so the round trip can be tested without a backend.
 */
import {
  ApiModelStatus, ModelInput, ModelLayoutDoc, StateInput, TestCase, TestCaseInput,
  TransitionInput, Variable,
} from '../../../core/api/api.types';
import { layoutOf, overlayFromLayout } from './layout-doc';
import {
  CanvasAnnotation, CanvasEdge, CanvasGroup, CanvasNode, ModelStatus, SHAPE_FOR_KIND, SIZE_FOR_SHAPE, StateKind,
  StateTest, TestCategory,
} from './model-editor.store';

/** The full content of one model, as the editor holds it. */
export interface PersistedModel {
  id: string;
  name: string;
  description: string;
  scenarioDesc: string;
  status: ModelStatus;
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  groups?: CanvasGroup[];
  /** Notes and text boxes; layout only. */
  annotations?: CanvasAnnotation[];
  /** Next test-id counter, so ids are never reused across sessions. */
  testSeq: number;
  /** Stored variables; not edited here, but sent back on every save. */
  variables?: Variable[];
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(id: string): boolean {
  return UUID_RE.test(id);
}

/**
 * Gives every state, transition and test a UUID.
 *
 * The backend keeps the ids a client supplies, and keeps a test case's
 * assignment as long as its state's id survives a save. So local ids must be
 * the database's ids — and models made before this (the demo ones, `ds0`)
 * have ids that are not UUIDs. Rewritten once; already-valid ids are kept.
 */
export function withUuids(m: PersistedModel): PersistedModel {
  const remap = new Map<string, string>();
  const fix = (id: string) => {
    if (isUuid(id)) return id;
    let next = remap.get(id);
    if (!next) {
      next = crypto.randomUUID();
      remap.set(id, next);
    }
    return next;
  };
  return {
    ...m,
    nodes: m.nodes.map(n => ({
      ...n,
      id: fix(n.id),
      tests: n.tests.map(t => ({ ...t, id: fix(t.id) })),
    })),
    edges: m.edges.map(e => ({ ...e, id: fix(e.id), fromId: fix(e.fromId), toId: fix(e.toId) })),
  };
}

// ── Status ───────────────────────────────────────────────────────────────────

/** The editor's three statuses onto the contract's two. */
export function toApiStatus(status: ModelStatus): ApiModelStatus {
  return status === 'approved' ? 'ready' : 'draft';
}

/**
 * Back again. `ready` is approved; `draft` is draft, unless the browser knows
 * it was `review`, which the contract cannot say.
 */
export function fromApiStatus(
  status: ApiModelStatus | string | undefined, local?: ModelStatus,
): ModelStatus {
  if (status === 'ready') return 'approved';
  return local === 'review' ? 'review' : 'draft';
}

// ── Graph ────────────────────────────────────────────────────────────────────

function toApiKind(kind: StateKind): StateInput['kind'] {
  return kind === 'initial' ? 'initial' : kind === 'final' ? 'final' : 'normal';
}

/** The model's graph and metadata, in the shape `PUT /models/{id}` takes. */
export function toModelInput(m: PersistedModel): ModelInput {
  const ids = new Set(m.nodes.map(n => n.id));
  const states: StateInput[] = m.nodes.map(n => ({
    id: n.id,
    name: n.label?.trim() || 'State',
    description: n.description?.trim() || undefined,
    kind: toApiKind(n.kind),
    position: { x: Math.round(n.x), y: Math.round(n.y) },
    // Always sent: a save replaces the whole model, so leaving tags out would delete them.
    requirements: n.requirements ?? [],
    ...(n.sharedState ? { sharedState: n.sharedState } : {}),
  }));
  const transitions: TransitionInput[] = m.edges
    // An edge to a state that is gone would make the whole save fail as a
    // structurally broken graph.
    .filter(e => ids.has(e.fromId) && ids.has(e.toId))
    .map(e => ({
      id: e.id,
      from: e.fromId,
      to: e.toId,
      event: e.label?.trim() || 'transition',
      guard: e.guard?.trim() || undefined,
      action: e.action?.trim() || undefined,
      expected: e.expected?.trim() || undefined,
      weight: e.weight,
      requirements: e.requirements ?? [],
    }));
  return {
    name: m.name?.trim() || 'Model',
    description: m.description?.trim() || undefined,
    status: toApiStatus(m.status),
    // Sent back as loaded: a save replaces the whole model, so leaving them
    // out would delete them.
    ...(m.variables ? { variables: m.variables } : {}),
    states,
    transitions,
    layout: layoutOf(m),
  };
}

// ── Test cases ───────────────────────────────────────────────────────────────

const CATEGORIES: TestCategory[] = ['unit', 'integration', 'feature'];
/** Labels earlier versions wrote the links under in the description (read as a fallback only). */
const LEGACY_IMPL = 'Implementation: ';
const LEGACY_BACKLOG = 'Backlog: ';

function lines(text: string | undefined): string[] {
  return (text ?? '').split('\n').map(l => l.trim()).filter(Boolean);
}

/**
 * A canvas test case as a stored one, assigned to its state.
 *
 * Given is the precondition; When and Then lines pair up into steps, by
 * position. Category and polarity travel as tags, which also makes them
 * filterable and export as Gherkin tags. The two links are fields of their
 * own.
 */
export function testToInput(t: StateTest, modelId: string, stateId: string): TestCaseInput {
  const when = lines(t.when);
  const then = lines(t.then);
  const steps = Array.from({ length: Math.max(when.length, then.length) }, (_, i) => ({
    action: when[i] ?? '',
    expected: then[i] ?? '',
    // The values a generated step starts with stay with it while the steps are not added or removed.
    ...(t.stepData?.length === Math.max(when.length, then.length) && t.stepData[i] ? { data: t.stepData[i] } : {}),
  }));
  return {
    name: t.name?.trim() || 'Test case',
    preconditions: lines(t.given).join('\n') || undefined,
    implementationUrl: t.implementationUrl?.trim() || undefined,
    backlogUrl: t.backlogUrl?.trim() || undefined,
    tags: [t.category, t.polarity],
    steps,
    assignments: [{ modelId, stateId }],
    ...(t.threatIds ? { threatIds: t.threatIds } : {}),
    ...(t.dataTable ? { dataTable: t.dataTable } : {}),
  };
}

/** A stored test case back onto the canvas. `seq` is display-only and local. */
export function testFromApi(tc: TestCase, seq: number, modelId?: string): StateTest {
  const tags = (tc.tags ?? []).map(t => t.toLowerCase());
  const descLines = (tc.description ?? '').split('\n');
  // Data saved before the links had fields still has them in the description.
  const legacy = (prefix: string) =>
    descLines.find(l => l.startsWith(prefix))?.slice(prefix.length).trim() ?? '';
  return {
    id: tc.id,
    seq,
    name: tc.name,
    category: CATEGORIES.find(c => tags.includes(c)) ?? 'feature',
    polarity: tags.includes('negative') ? 'negative' : 'positive',
    given: tc.preconditions ?? '',
    when: tc.steps.map(s => s.action?.trim()).filter(Boolean).join('\n'),
    then: tc.steps.map(s => s.expected?.trim()).filter(Boolean).join('\n'),
    ...(tc.steps.some(s => s.data) ? { stepData: tc.steps.map(s => s.data) } : {}),
    implementationUrl: tc.implementationUrl ?? legacy(LEGACY_IMPL),
    backlogUrl: tc.backlogUrl ?? legacy(LEGACY_BACKLOG),
    ...(tc.threatIds?.length ? { threatIds: tc.threatIds } : {}),
    ...(tc.dataTable ? { dataTable: tc.dataTable } : {}),
    ...(modelId ? {
      path: tc.assignments
        .filter(a => a.modelId === modelId && (a.stateId || a.transitionId))
        .map(a => ({
          targetId: (a.transitionId ?? a.stateId)!,
          kind: a.transitionId ? 'transition' as const : 'state' as const,
          ...(a.stepOrder !== undefined ? { stepOrder: a.stepOrder } : {}),
        })),
    } : {}),
    ...(tc.lastResult ? {
      lastResult: {
        status: tc.lastResult.status,
        executedAt: tc.lastResult.executedAt,
        ...(tc.lastResult.message ? { message: tc.lastResult.message } : {}),
      },
    } : {}),
  };
}

// ── Loading ──────────────────────────────────────────────────────────────────

/** What `GET /models/{id}` returns, as far as loading needs. */
export interface RemoteModel {
  name: string;
  description?: string;
  status?: string;
  variables?: Variable[];
  states: StateInput[];
  transitions: TransitionInput[];
  layout?: ModelLayoutDoc | null;
}

/**
 * A stored model, with the browser's overlay merged in by id.
 *
 * The database wins for everything it holds. The overlay — the copy in
 * memory, or else the stored layout — contributes only what the graph cannot
 * carry: a state keeps its shape, colour and size; a
 * `normal` state the browser knows to be a decision stays one; a transition
 * keeps its curve and connector dots; groups and test numbers come along.
 * Anything the browser has that the database does not is dropped — the
 * database is the copy that is shared.
 */
export function fromRemote(
  remote: RemoteModel,
  testCases: TestCase[],
  modelId: string,
  scenarioDesc: string,
  local: PersistedModel | null,
): PersistedModel {
  // Without an in-memory copy, the stored layout plays its part (ADR 0010).
  local = local ?? overlayFromLayout(remote.layout);
  const localNodes = new Map((local?.nodes ?? []).map(n => [n.id, n]));
  const localEdges = new Map((local?.edges ?? []).map(e => [e.id, e]));
  const localTests = new Map(
    (local?.nodes ?? []).flatMap(n => n.tests).map(t => [t.id, t]));

  let nextSeq = local?.testSeq ?? 1;
  const seqFor = (id: string) => {
    const known = localTests.get(id)?.seq;
    if (known !== undefined) return known;
    return nextSeq++;
  };

  const testsByState = new Map<string, StateTest[]>();
  for (const tc of testCases) {
    const assignment = tc.assignments.find(a => a.modelId === modelId && a.stateId);
    if (!assignment?.stateId) continue;
    const list = testsByState.get(assignment.stateId) ?? [];
    list.push(testFromApi(tc, seqFor(tc.id), modelId));
    testsByState.set(assignment.stateId, list);
  }

  const nodes: CanvasNode[] = remote.states.map((s, i) => {
    const id = s.id ?? crypto.randomUUID();
    const prior = localNodes.get(id);
    const apiKind: StateKind = s.kind === 'initial' ? 'initial'
      : s.kind === 'final' ? 'final' : 'regular';
    // `decision` survives only while the database still calls it `normal`:
    // a change to initial or final made elsewhere wins.
    const kind: StateKind = apiKind === 'regular' && prior?.kind === 'decision'
      ? 'decision' : apiKind;
    const shape = prior?.shape ?? SHAPE_FOR_KIND[kind];
    const size = prior?.w && prior?.h ? { w: prior.w, h: prior.h } : SIZE_FOR_SHAPE[shape];
    return {
      id,
      label: s.name,
      kind,
      x: s.position?.x ?? 80 + (i % 4) * 200,
      y: s.position?.y ?? 80 + Math.floor(i / 4) * 140,
      ...size,
      shape,
      ...(prior?.style ? { style: prior.style } : {}),
      description: s.description,
      ...(s.requirements?.length ? { requirements: s.requirements } : {}),
      ...(s.sharedState ? { sharedState: s.sharedState } : {}),
      tests: (testsByState.get(id) ?? []).sort((a, b) => a.seq - b.seq),
    };
  });

  const edges: CanvasEdge[] = remote.transitions.map(t => {
    const id = t.id ?? crypto.randomUUID();
    const prior = localEdges.get(id);
    return {
      id,
      fromId: t.from,
      toId: t.to,
      label: t.event,
      guard: t.guard,
      action: t.action,
      ...(t.expected ? { expected: t.expected } : {}),
      ...(t.weight !== undefined && t.weight !== null ? { weight: t.weight } : {}),
      ...(t.requirements?.length ? { requirements: t.requirements } : {}),
      curve: prior?.curve ?? 0,
      fromAnchor: prior?.fromAnchor,
      toAnchor: prior?.toAnchor,
      ...(prior?.waypoints ? { waypoints: prior.waypoints } : {}),
      ...(prior?.routing ? { routing: prior.routing } : {}),
      ...(prior?.labelOffset ? { labelOffset: prior.labelOffset } : {}),
      ...(prior?.style ? { style: prior.style } : {}),
    };
  });

  const maxSeq = nodes.flatMap(n => n.tests).reduce((m, t) => Math.max(m, t.seq), 0);
  return {
    id: local?.id ?? '',
    name: remote.name,
    description: remote.description ?? '',
    scenarioDesc,
    status: fromApiStatus(remote.status, local?.status),
    nodes,
    edges,
    groups: local?.groups ?? [],
    ...(local?.annotations?.length ? { annotations: local.annotations } : {}),
    testSeq: Math.max(nextSeq, maxSeq + 1),
    variables: remote.variables ?? [],
  };
}

/**
 * A stable fingerprint of what a save would send, so a save that would change
 * nothing is skipped. Only covers what reaches the database: moving a group
 * or recolouring a state is not a reason to call the API.
 */
export function remoteFingerprint(m: PersistedModel): string {
  const tests = m.nodes.flatMap(n =>
    n.tests.map(t => [n.id, t.id, testToInput(t, '', n.id)]));
  return JSON.stringify([toModelInput(m), m.scenarioDesc ?? '', tests]);
}
