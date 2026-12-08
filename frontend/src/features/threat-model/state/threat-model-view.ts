/**
 * Pure helpers of the threat modeling workspace: labels, the component type
 * taxonomy, tabs, exports and diagram placement. See
 * docs/specification/09-threat-modeling.md and 06-ui.md.
 */
import {
  ArchComponent, ArchComponentType, ArchLayer, Control, ControlFlag, Flow, RiskLevel, SecurityTest, Threat,
  ThreatFlag, ThreatModelMethod, ThreatTarget,
} from '../../../core/api/threat-model-api';
import type { DotState, PhaseDef } from '../../../shared/components';

/** Workspace tabs, in order; the slug is the URL segment. */
export const TABS = [
  { slug: 'overview', label: 'Overview' },
  { slug: 'diagram', label: 'Diagram' },
  { slug: 'components', label: 'Components' },
  { slug: 'tasks', label: 'Architecture tasks' },
  { slug: 'data-flows', label: 'Data flows' },
  { slug: 'attack-surface', label: 'Attack surface' },
  { slug: 'zones', label: 'Zones' },
  { slug: 'assets', label: 'Assets' },
  { slug: 'use-cases', label: 'Use cases' },
  { slug: 'threats', label: 'Threats' },
  { slug: 'stride', label: 'STRIDE matrix' },
  { slug: 'attack-trees', label: 'Attack trees' },
  { slug: 'risks', label: 'Risks' },
  { slug: 'controls', label: 'Controls' },
  { slug: 'patterns', label: 'Control patterns' },
  { slug: 'requirements', label: 'Requirements' },
  { slug: 'security-tests', label: 'Security tests' },
  { slug: 'baselines', label: 'Baselines' },
  { slug: 'management', label: 'Management' },
  { slug: 'report', label: 'Report' },
] as const;
export type TabSlug = (typeof TABS)[number]['slug'];

/**
 * The tabs grouped by phase of the work. Two pages are shown inside another (issue #130): the description under
 * the overview and the STRIDE walkthrough as the second view of the STRIDE page; their addresses keep working.
 */
export const TM_PHASES: PhaseDef[] = [
  { key: 'describe', label: 'Describe', items: [
    { key: 'overview', label: 'Overview', icon: 'dashboard' },
    { key: 'diagram', label: 'Diagram', icon: 'schema' },
    { key: 'components', label: 'Components', icon: 'widgets' },
    { key: 'tasks', label: 'Architecture tasks', icon: 'checklist' },
    { key: 'data-flows', label: 'Data flows', icon: 'swap_horiz' },
    { key: 'attack-surface', label: 'Attack surface', icon: 'radar' },
    { key: 'zones', label: 'Zones', icon: 'security' },
    { key: 'assets', label: 'Assets', icon: 'inventory_2' },
  ] },
  { key: 'assess', label: 'Assess', items: [
    { key: 'use-cases', label: 'Use cases', icon: 'route' },
    { key: 'threats', label: 'Threats', icon: 'bolt' },
    { key: 'attack-trees', label: 'Attack trees', icon: 'account_tree' },
    { key: 'stride', label: 'STRIDE matrix', icon: 'grid_on' },
    { key: 'risks', label: 'Risks', icon: 'warning' },
  ] },
  { key: 'mitigate', label: 'Mitigate', items: [
    { key: 'controls', label: 'Controls', icon: 'verified_user' },
    { key: 'patterns', label: 'Control patterns', icon: 'extension' },
    { key: 'requirements', label: 'Requirements', icon: 'rule' },
    { key: 'security-tests', label: 'Security tests', icon: 'fact_check' },
  ] },
  { key: 'report', label: 'Report', items: [
    { key: 'baselines', label: 'Baselines', icon: 'bookmark' },
    { key: 'management', label: 'Management', icon: 'monitoring' },
    { key: 'report', label: 'Report', icon: 'summarize' },
  ] },
];

/**
 * The phases for a method (ADR 0049): a TRA review has the Risks tab and no STRIDE matrix, a STRIDE review the
 * matrix and no Risks tab. The hidden tab stays reachable by its address.
 */
export function phasesFor(method: ThreatModelMethod | undefined): PhaseDef[] {
  const hide = method === 'stride' ? ['risks'] : ['stride'];
  return TM_PHASES.map(p => ({ ...p, items: p.items.filter(i => !hide.includes(i.key)) }));
}

/** What the tabs' status circles judge: the collections of the threat model. */
export interface TabFacts {
  components: readonly unknown[];
  flows: readonly unknown[];
  zones: readonly unknown[];
  assets: readonly unknown[];
  threats: readonly Pick<Threat, 'status' | 'currentLevel'>[];
  controls: readonly Pick<Control, 'status'>[];
  tests: readonly Pick<SecurityTest, 'status' | 'lastResult'>[];
  baselines: readonly unknown[];
  /** Missing-information findings of the summary; null while it is not read. */
  warnings: number | null;
  /** Applicable and considered cells of the STRIDE matrix; null while it is not read. */
  stride?: { applicable: number; considered: number } | null;
  /** Architecture tasks: open and all; null while not read. */
  tasks?: { open: number; total: number } | null;
  /** Controls created from a pattern. */
  patternControls?: number;
  /** Use cases; 0 while not read. */
  useCases?: number;
  /** Items covered by a verified control and all items of the catalogues; null while not read. */
  requirements?: { covered: number; total: number } | null;
  /** Flows reviewed and all flows of the STRIDE walkthrough; null while it is not read. */
  walk?: { reviewed: number; flows: number } | null;
  /** Scope, objectives, assumptions and exclusions of the threat model, in this order. */
  description: readonly (string | null | undefined)[];
}

const count = (n: number): DotState => (n > 0 ? 'done' : 'open');

/**
 * How far a tab is, from what the threat model holds: done (green) when what the tab is for exists and nothing
 * is left to review, started (yellow) when only part of it does, open when it is empty. Null for the report, which
 * has nothing to complete.
 */
export function tabState(slug: TabSlug, f: TabFacts): DotState | null {
  switch (slug) {
    case 'overview': {
      // The overview page also holds the description: done with a scope and objectives, started with any text.
      const [scope, objectives] = f.description.map(t => !!t?.trim());
      const described = scope && objectives;
      const anyText = f.description.some(t => !!t?.trim());
      if (f.components.length === 0) return anyText ? 'started' : 'open';
      return f.warnings === 0 && described ? 'done' : 'started';
    }
    case 'diagram':
      return f.components.length > 0 && f.flows.length > 0 ? 'done' : f.components.length > 0 ? 'started' : 'open';
    case 'components': return count(f.components.length);
    case 'data-flows': return count(f.flows.length);
    case 'zones': return count(f.zones.length);
    case 'assets': return count(f.assets.length);
    case 'threats': {
      const live = f.threats.filter(t => t.status !== 'dismissed');
      return live.length === 0 ? 'open' : live.some(t => t.status === 'candidate') ? 'started' : 'done';
    }
    case 'stride': {
      // The page has the matrix and the walkthrough: done when the matrix is and no flow review is half done.
      const m = f.stride;
      const matrix: DotState = !m || m.considered === 0 ? 'open' : m.considered >= m.applicable ? 'done' : 'started';
      const w = f.walk;
      const walk: DotState = !w || w.flows === 0 || w.reviewed === 0 ? 'open' : w.reviewed >= w.flows ? 'done' : 'started';
      if (matrix === 'open' && walk === 'open') return 'open';
      return matrix === 'done' && walk !== 'started' ? 'done' : 'started';
    }
    case 'risks': {
      const rated = f.threats.filter(t => t.status === 'open' || t.status === 'mitigated' || t.status === 'accepted');
      const n = rated.filter(t => t.currentLevel).length;
      return rated.length === 0 || n === 0 ? 'open' : n === rated.length ? 'done' : 'started';
    }
    case 'controls':
      return f.controls.length === 0 ? 'open' : f.controls.every(c => c.status !== 'planned') ? 'done' : 'started';
    case 'security-tests': {
      const live = f.tests.filter(t => t.status !== 'obsolete');
      return live.length === 0 ? 'open' : live.every(t => t.lastResult) ? 'done' : 'started';
    }
    case 'tasks': {
      const t = f.tasks;
      return !t || t.total === 0 ? 'open' : t.open === 0 ? 'done' : t.open < t.total ? 'started' : 'open';
    }
    case 'patterns': return count(f.patternControls ?? 0);
    case 'use-cases': return count(f.useCases ?? 0);
    case 'requirements': {
      const r = f.requirements;
      return !r || r.total === 0 || r.covered === 0 ? 'open' : r.covered >= r.total ? 'done' : 'started';
    }
    case 'baselines': return count(f.baselines.length);
    case 'attack-trees': return null;
    case 'attack-surface': return null;
    case 'management': return null;
    case 'report': return null;
  }
}

export function isTab(s: string | null | undefined): s is TabSlug {
  return TABS.some(t => t.slug === s);
}

/** "information-disclosure" → "Information disclosure". */
export function humanize(value: string | null | undefined): string {
  if (!value) return '';
  const s = value.replace(/-/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

const SPECIAL: Record<string, string> = {
  api: 'REST/GraphQL API', 'api-gateway': 'API gateway', 'cicd-pipeline': 'CI/CD pipeline',
  'third-party-saas': 'Third-party SaaS', dmz: 'DMZ', cicd: 'CI/CD',
  'identity-security': 'Identity and security', 'not-run': 'Not run',
};

/** Display label of an enum value. */
export function label(value: string | null | undefined): string {
  return value ? SPECIAL[value] ?? humanize(value) : '';
}

/** Component types grouped by layer, in the order the editor offers them. */
export const TYPE_GROUPS: { layer: ArchLayer; types: ArchComponentType[] }[] = [
  { layer: 'client', types: ['web-frontend', 'mobile-app', 'desktop-client', 'browser-extension'] },
  { layer: 'integration', types: ['api-gateway', 'api', 'message-broker', 'webhook', 'external-connector'] },
  { layer: 'logic', types: ['service', 'worker', 'scheduler', 'serverless-function'] },
  { layer: 'data', types: ['relational-database', 'object-storage', 'cache', 'search-index', 'file-store', 'backup'] },
  { layer: 'identity-security', types: ['identity-provider', 'authorization-service', 'secrets-manager', 'key-management', 'audit-service'] },
  { layer: 'platform', types: ['cloud-service', 'container-platform', 'cicd-pipeline', 'third-party-saas', 'library'] },
  { layer: 'external', types: ['human-user', 'external-system', 'linked-threat-model'] },
];

export function layerOf(t: ArchComponentType): ArchLayer {
  return TYPE_GROUPS.find(g => g.types.includes(t))?.layer ?? 'logic';
}

/** Marks something that came from an accepted AI proposal; text, never colour alone. */
export function aiMark(x: { origin?: string; source?: string | null }): string {
  return x.origin === 'ai' ? ' ✦ AI' : '';
}

/** Risk level as a symbol and a word, never colour alone. */
export const LEVEL_TEXT: Record<RiskLevel, string> = {
  low: '▁ Low', moderate: '▃ Moderate', high: '▆ High', critical: '█ Critical',
};
export const LEVEL_ORDER: RiskLevel[] = ['low', 'moderate', 'high', 'critical'];

export function levelText(l: RiskLevel | null | undefined): string {
  return l ? LEVEL_TEXT[l] : 'Not assessed';
}

/** Highest level among the given ones, or null. */
export function highestLevel(levels: (RiskLevel | null)[]): RiskLevel | null {
  let best = -1;
  for (const l of levels) if (l) best = Math.max(best, LEVEL_ORDER.indexOf(l));
  return best < 0 ? null : LEVEL_ORDER[best];
}

export const FLAG_TEXT: Record<ThreatFlag, string> = {
  'no-control': 'No control',
  'planned-controls-only': 'Controls planned only',
  'unsupported-reduction': 'Current risk lower than inherent without an implemented control',
  overdue: 'Overdue',
  'failing-test': '✗ Failing test',
  'residual-above-current': 'Residual risk above current risk',
  'unsupported-residual': 'Residual risk lower than current without a verified control',
  'acceptance-expired': 'Risk acceptance expired',
};

/** Flags the Risks tab explains: the residual ones and a lapsed acceptance. */
export function isRiskFlag(f: ThreatFlag): boolean {
  return f === 'residual-above-current' || f === 'unsupported-residual' || f === 'acceptance-expired';
}

export const CONTROL_FLAG_TEXT: Record<ControlFlag, string> = {
  'verification-overdue': 'Verification overdue',
  'verified-without-evidence': 'Verified without evidence',
};

/** Likelihood and impact scale names (09-threat-modeling.md). */
export const LIKELIHOOD = ['Rare', 'Unlikely', 'Possible', 'Likely', 'Almost certain'];
export const IMPACT = ['Negligible', 'Minor', 'Moderate', 'Major', 'Severe'];

/** Display name of a threat target. */
export function targetName(
  t: ThreatTarget, components: ArchComponent[], flows: Flow[],
): string {
  if (t.kind === 'component') return components.find(c => c.id === t.id)?.name ?? '(deleted)';
  const f = flows.find(x => x.id === t.id);
  if (!f) return '(deleted)';
  const n = (id: string) => components.find(c => c.id === id)?.name ?? '?';
  return `${n(f.sourceId)} → ${n(f.targetId)}`;
}

/** Threats that are open (or accepted) and target the component or flow. */
export function openThreatsOn(id: string, threats: Threat[]): Threat[] {
  return threats.filter(t =>
    (t.status === 'open' || t.status === 'accepted') && t.targets.some(x => x.id === id));
}

// ── CSV and Gherkin ────────────────────────────────────────────────────────

function cell(v: string | number | null | undefined): string {
  const s = v == null ? '' : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function csv(rows: (string | number | null | undefined)[][]): string {
  return rows.map(r => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

/** Risk register: one row per assessed threat. */
export function riskRegisterCsv(threats: Threat[]): string {
  const assessed = threats.filter(t => t.inherent || t.current || t.residual);
  return csv([
    ['id', 'title', 'status', 'inherentScore', 'inherentLevel', 'currentScore', 'currentLevel',
      'residualScore', 'residualLevel', 'treatment', 'riskOwner', 'dueDate', 'acceptedBy',
      'acceptanceExpires', 'origin', 'source'],
    ...assessed.map(t => [
      t.displayId, t.title, t.effectiveStatus ?? t.status, t.inherentScore, t.inherentLevel,
      t.currentScore, t.currentLevel, t.residualScore, t.residualLevel, t.treatment, t.riskOwner,
      t.dueDate, t.acceptedBy, t.acceptanceExpires, t.origin, t.source,
    ]),
  ]);
}

/** Security tests: one row per test, steps joined. */
export function securityTestsCsv(tests: SecurityTest[], threats: Threat[]): string {
  const ids = (xs: string[]) => xs.map(id => threats.find(t => t.id === id)?.displayId ?? id).join(' ');
  return csv([
    ['id', 'title', 'type', 'status', 'threats', 'preconditions', 'steps', 'lastResult', 'origin', 'source'],
    ...tests.map(t => [
      t.displayId, t.title, t.type, t.status, ids(t.threatIds), t.preconditions.join('; '),
      t.steps.map((s, i) => `${i + 1}. ${s.action} => ${s.expected}`).join(' | '),
      t.lastResult?.outcome ?? '', t.origin, t.source,
    ]),
  ]);
}

/** Gherkin: one scenario per test, tagged `@sec-<id>` and with its threats. */
export function securityTestsGherkin(tests: SecurityTest[], threats: Threat[], feature: string): string {
  const one = (s: string) => s.replace(/\s*\n\s*/g, ' ').trim();
  const out = [`Feature: ${one(feature)}`, ''];
  for (const t of tests) {
    const tags = [`@sec-${t.id}`, ...t.threatIds.map(id => `@${threats.find(x => x.id === id)?.displayId ?? id}`)];
    out.push(`  ${tags.join(' ')}`);
    out.push(`  Scenario: ${one(t.title)}`);
    t.preconditions.forEach((p, i) => out.push(`    ${i ? 'And' : 'Given'} ${one(p)}`));
    for (const s of t.steps) {
      out.push(`    When ${one(s.action)}`);
      if (s.expected.trim()) out.push(`    Then ${one(s.expected)}`);
    }
    out.push('');
  }
  return out.join('\n');
}

/** Triggers a file download in the browser. */
export function download(name: string, content: string, type: string): void {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

// ── Diagram ────────────────────────────────────────────────────────────────

export interface Rect { x: number; y: number; w: number; h: number }

/** The smallest region that contains the point, by id. */
export function regionAt(p: { x: number; y: number }, regions: Map<string, Rect>): string | null {
  let best: string | null = null;
  let area = Infinity;
  for (const [id, r] of regions) {
    if (p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h && r.w * r.h < area) {
      best = id;
      area = r.w * r.h;
    }
  }
  return best;
}

const overlaps = (a: Rect, b: Rect, gap = 16) =>
  a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;

/**
 * A free spot of size w×h: inside `within` when given, else to the right of
 * everything, scanning a grid until nothing overlaps.
 */
export function freeSpot(taken: Rect[], w: number, h: number, within?: Rect): { x: number; y: number } {
  const step = 24;
  const x0 = within ? within.x + 24 : 40;
  const y0 = within ? within.y + 40 : 40;
  const maxX = within ? within.x + within.w - w - 16 : 40 + 12 * (w + 48);
  for (let row = 0; row < 200; row++) {
    for (let x = x0; x <= Math.max(x0, maxX); x += step) {
      const r = { x, y: y0 + row * step, w, h };
      if (!taken.some(t => overlaps(r, t))) return { x: r.x, y: r.y };
    }
  }
  return { x: x0, y: y0 + taken.length * (h + 24) };
}

/**
 * Addresses of pages that now live inside another one (issue #130): the page to open and, for STRIDE, the view.
 * They keep working as redirects.
 */
export const LEGACY_TABS: Record<string, { tab: TabSlug; view?: string }> = {
  description: { tab: 'overview' },
  'stride-walkthrough': { tab: 'stride', view: 'walkthrough' },
};
