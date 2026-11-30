import type { DotState, PhaseDef } from '../../../shared/components';
import { Facts, STAGES } from './dr-guide';

/**
 * The pages of the disaster recovery view as tabs, in the order a plan is built: the guide first (the main view),
 * then what the service is (impact, elements, dependencies, diagram), what can go wrong (disruptions, strategies),
 * how it is recovered (runbooks, runs, roles, communication) and how that is proven (tests, actions, analysis, plan).
 */
export interface DrTab { key: string; label: string }

export const DR_TABS: DrTab[] = [
  { key: 'guide', label: 'Guide' },
  { key: 'business-impacts', label: 'Business impact' },
  { key: 'elements', label: 'Elements' },
  { key: 'dependencies', label: 'Dependencies' },
  { key: 'diagram', label: 'Diagram' },
  { key: 'disruptions', label: 'Disruptions' },
  { key: 'strategies', label: 'Strategies' },
  { key: 'runbooks', label: 'Runbooks' },
  { key: 'runs', label: 'Recovery runs' },
  { key: 'roles', label: 'Roles' },
  { key: 'communication-rules', label: 'Communication rules' },
  { key: 'tests', label: 'DR tests' },
  { key: 'action-items', label: 'Action items' },
  { key: 'analysis', label: 'Analysis' },
  { key: 'plan', label: 'Plan' },
];

/** Plan is the overall result: its own item in the bar, outside the phases. */
export const DR_PLAN_ICON = 'flag';

/**
 * The phases of the plan, in the order the work goes (the issue's five, with Business impact under Understand). Plan
 * is the overall result and stays outside the phases, as its own action in the header. Every other page of DR_TABS
 * is in exactly one phase, so every page keeps a direct link.
 */
export const DR_PHASES: PhaseDef[] = [
  { key: 'understand', label: 'Understand', items: [
    { key: 'guide', label: 'Guide', icon: 'route' },
    { key: 'business-impacts', label: 'Business impact', icon: 'monitoring' },
    { key: 'elements', label: 'Elements', icon: 'dns' },
  ] },
  { key: 'design', label: 'Design', items: [
    { key: 'dependencies', label: 'Dependencies', icon: 'account_tree' },
    { key: 'diagram', label: 'Diagram', icon: 'schema' },
    { key: 'disruptions', label: 'Disruptions', icon: 'bolt' },
  ] },
  { key: 'recovery', label: 'Define recovery', items: [
    { key: 'strategies', label: 'Strategies', icon: 'strategy' },
    { key: 'runbooks', label: 'Runbooks', icon: 'menu_book' },
    { key: 'runs', label: 'Recovery runs', icon: 'play_circle' },
  ] },
  { key: 'responsibilities', label: 'Assign responsibilities', items: [
    { key: 'roles', label: 'Roles', icon: 'groups' },
    { key: 'communication-rules', label: 'Communication rules', icon: 'campaign' },
    { key: 'action-items', label: 'Action items', icon: 'task_alt' },
  ] },
  { key: 'validate', label: 'Validate', items: [
    { key: 'tests', label: 'DR tests', icon: 'fact_check' },
    { key: 'analysis', label: 'Analysis', icon: 'analytics' },
  ] },
];

/** Every page of the view, in tab order (also what the search offers). */
export const DR_PAGES: DrTab[] = DR_TABS;

/** The page a URL shows (`/disaster-recovery/<project>/<page>[/…]`), or null. */
export function drPageOf(url: string): string | null {
  const m = /^\/disaster-recovery\/[^/?#]+\/([^/?#]+)/.exec(url);
  return m ? m[1] : null;
}

const stage = (key: string) => STAGES.find(s => s.key === key)!;
const asDot = (s: 'done' | 'warning' | 'open'): DotState => (s === 'warning' ? 'started' : s);
const byCount = (n: number): DotState => (n > 0 ? 'done' : 'open');

/**
 * How far a page is, from what the plan holds: done when what the page is for exists, started when only part of
 * it does. Null for a page with nothing to complete (recovery runs and action items are work, not a plan part).
 */
export function drTabState(key: string, f: Facts, score: number | null): DotState | null {
  switch (key) {
    case 'guide': {
      const states = STAGES.map(s => s.state(f));
      return states.every(s => s === 'done') ? 'done' : states.some(s => s !== 'open') ? 'started' : 'open';
    }
    case 'business-impacts': return asDot(stage('bia').state(f));
    case 'elements': return byCount(f.elements);
    case 'dependencies': return byCount(f.dependencies);
    case 'diagram': return f.elements > 0 && f.dependencies > 0 ? 'done' : f.elements > 0 ? 'started' : 'open';
    case 'disruptions': return asDot(stage('disruptions').state(f));
    case 'strategies': return asDot(stage('strategies').state(f));
    case 'runbooks': return asDot(stage('runbooks').state(f));
    case 'roles': return byCount(f.roles);
    case 'communication-rules': return byCount(f.rules);
    case 'tests': return byCount(f.completedTests);
    case 'analysis': return score === null ? null : score >= 100 ? 'done' : score > 0 ? 'started' : 'open';
    case 'plan': return byCount(f.planVersions);
    default: return null;
  }
}

/**
 * Whether a page has something that needs a decision or work, from what the plan holds (shown as a warning in the
 * quick links): disruptions not decided yet, DR-required disruptions without a strategy, strategies without an
 * approved runbook.
 */
export function drTabAttention(key: string, f: Facts): boolean {
  switch (key) {
    case 'disruptions': return f.undecided > 0;
    case 'strategies': return f.needing > f.withStrategy;
    case 'runbooks': return f.withStrategy > f.withRunbook;
    default: return false;
  }
}
