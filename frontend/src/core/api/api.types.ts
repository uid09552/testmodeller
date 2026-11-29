import type { components } from './generated/openapi';
/**
 * Wire types for `/api/v1`, mirroring docs/specification/openapi.yaml.
 *
 * The contract is the source of truth. Types that match a schema one to one are aliases of
 * `generated/openapi.ts` (ADR 0035, `npm run gen:api`). The rest stay hand-written, either because
 * the editor needs a looser or richer shape or because the spec and the client disagree; see
 * `contract-guard.ts` for what is checked against the generated types.
 */

type Schemas = components['schemas'];

/** RFC 7807 problem details. */
export interface Problem {
  type?: string;
  title?: string;
  status?: number;
  detail?: string;
  errors?: { field: string; message: string }[];
}

export type JobStatus = 'queued' | 'running' | 'succeeded' | 'failed';

export interface Job {
  id: string;
  status: JobStatus;
  proposalIds?: string[];
  error?: Problem;
}

export type ProposalKind = Schemas['ProposalKind'];

export type ProposalStatus = Schemas['ProposalStatus'];

export type ProposalRequest = Schemas['ProposalRequest'];

export interface Proposal {
  id: string;
  projectId: string;
  featureId?: string;
  modelId?: string;
  kind: ProposalKind;
  status: ProposalStatus;
  /** Shape depends on `kind`; see the payload types below. */
  payload: unknown;
  rationale?: string;
  /** Model id of the LLM that produced it. */
  source?: string;
  resultingEntityId?: string;
  createdAt: string;
}

// ── Proposal payloads, by kind ────────────────────────────────────────────────

export type TestStepInput = Schemas['TestStepInput'];

/** Payload of a `test-cases` proposal: one test case per proposal. */
export type TestCaseInput = Schemas['TestCaseInput'];

/** Payload of a `test-data` proposal: the partitions to set on named variables of the model. */
export interface TestDataPayload {
  variables: { name: string; partitions: Partition[] }[];
}

/** Payload of a `feature-description` proposal. */
export interface FeatureDescriptionPayload {
  scenarioDescription: string;
}

/** The API's state kinds; the canvas has more (see `ai-chat.store`). */
export type ApiStateKind = 'initial' | 'normal' | 'final';

export type StateInput = Schemas['StateInput'];

export type TransitionInput = Schemas['TransitionInput'];

/** The contract's model status; the editor has more (see model-mapping). */
export type ApiModelStatus = 'draft' | 'ready';

export type AssignmentInput = Schemas['AssignmentInput'];

/** A stored test case, as `GET /models/{id}/test-cases` returns it. */
/** An imported execution result (`TestResult` in openapi.yaml). */
export type ResultStatus = 'passed' | 'failed' | 'skipped' | 'error';
export type TestResult = Schemas['TestResult'];

export interface TestCase extends TestCaseInput {
  id: string;
  version: number;
  featureId: string;
  assignments: (AssignmentInput & { testCaseId: string })[];
  /** Read-only: most recent imported result. */
  lastResult?: TestResult;
  /** How it was created (`Origin` in openapi.yaml). */
  origin?: 'manual' | 'generated' | 'ai';
  /** The model a generated test case came from. */
  generatedFromModelId?: string;
}

/** Payload of a `states-and-transitions` proposal. */
export interface ElementsPayload {
  states: StateInput[];
  transitions: TransitionInput[];
}

/** A model variable (`Variable` in openapi.yaml). The editor carries these through unchanged. */
export type Variable = Schemas['Variable'];

/** One equivalence class of a variable: integers by range, strings and booleans by values. */
export type Partition = Schemas['Partition'];

/** The editor's layout (`ModelLayout`, ADR 0010): opaque to the backend. */
export type ModelLayoutDoc = Record<string, unknown>;

/** Payload of a `model` proposal, and the body of a model save. */
export interface ModelInput {
  name: string;
  description?: string;
  status?: ApiModelStatus;
  variables?: Variable[];
  states?: StateInput[];
  transitions?: TransitionInput[];
  /** Absent keeps the stored layout; `null` clears it. */
  layout?: ModelLayoutDoc | null;
}

// ── Settings ──────────────────────────────────────────────────────────────────

/** The providers the contract allows. */
export type AiProvider = 'openai-compatible' | 'anthropic' | 'local' | 'none';

/** A personal API key for the MCP endpoint (tag `ApiKeys`); never holds the secret. */
export type ApiKey = Schemas['ApiKey'];

export type ApiKeyInput = Schemas['ApiKeyInput'];

/** The response to creating a key: the only time `key` is ever returned. */
export type ApiKeyCreated = Schemas['ApiKeyCreated'];

export type AiSettings = Schemas['AiSettings'];

