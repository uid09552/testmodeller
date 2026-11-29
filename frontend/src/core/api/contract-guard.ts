/**
 * Compile-time guard against drift between the hand-written wire types and the contract
 * (ADR 0035). Nothing runs: `tsc` fails when a hand-written type stops being assignable to the
 * type generated from `docs/specification`, e.g. after a field was renamed in the spec.
 *
 * Types that are aliases of the generated ones (see `api.types.ts`) need no check. The types
 * below are kept by hand because the client sends or reads more or less than the spec says;
 * each is checked one way: what the client builds must be valid for the spec.
 *
 * Known drift, not checked here because the hand-written type is wider than the spec says
 * (the contract is read-only for the frontend, so these are reported, not fixed):
 * - `Problem` (all fields optional by design: a proxy error is not always RFC 7807).
 * - `Proposal.payload`, `TmProposal.payload`, `DrItem.data`: typed `unknown` or `Record<string, unknown>`.
 * - `ModelSummary.status`, `Model.status`: `string`, the editor has more statuses than the spec's enum.
 * - `ModelComparison.meta.fields`: `string[]`, the spec lists an enum.
 * - `TestCase`: no `createdAt`/`updatedAt`, which the spec's `Audit` requires.
 * - `Traceability.requirements`: optional by hand, required in the spec.
 * - Threat model entities and `ServiceInput`/`DrService`: optional fields also accept `null`
 *   (to clear a value on `PUT`), which the spec does not declare as nullable.
 */
import type { components as Api } from './generated/openapi';
import type { components as Dr } from './generated/openapi-dr';
import { ModelInput } from './api.types';
import type { SimulationRequest } from './org-api';
import type {
  Baseline, BaselineComparison, ComparedThreat, CompletenessFinding, Crossing,
  ThreatModelSummary, TmContextPreview,
} from './threat-model-api';
import type {
  DependencyAnalysis, DrItem, PlanVersion, Requirement, Run, StrategyCheck, Template,
} from './dr-api';

type S = Api['schemas'];
type D = Dr['schemas'];

/** Fails to compile unless `H` (hand-written) is assignable to `G` (generated). */
type Fits<H extends G, G> = H extends G ? true : never;

export type ContractGuard = [
  Fits<ModelInput, S['ModelInput']>,
  Fits<SimulationRequest, S['SimulationRequest']>,
  Fits<Baseline, S['Baseline']>,
  Fits<BaselineComparison, S['BaselineComparison']>,
  Fits<ThreatModelSummary, S['ThreatModelSummary']>,
  Fits<Crossing, S['Crossing']>,
  Fits<CompletenessFinding, S['CompletenessFinding']>,
  Fits<TmContextPreview, S['TmContextPreview']>,
  Fits<ComparedThreat, S['ComparedThreat']>,
  Fits<DrItem, D['Item']>,
  Fits<Run, D['Run']>,
  Fits<DependencyAnalysis, D['DependencyAnalysis']>,
  Fits<StrategyCheck, D['StrategyCheck']>,
  Fits<Requirement, D['Requirement']>,
  Fits<Template, D['Template']>,
  Fits<PlanVersion, D['PlanVersion']>,
];
