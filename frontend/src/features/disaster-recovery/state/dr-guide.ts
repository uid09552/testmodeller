import { DrItem } from '../../../core/api/dr-api';

/** What the guide knows about an IT service, counted from its items. */
export interface Facts {
  hasOwner: boolean;
  hasObjectives: boolean;
  hasMtpd: boolean;
  impacts: number;
  elements: number;
  dependencies: number;
  disruptions: number;
  undecided: number;
  /** Disruptions decided as "DR required". */
  needing: number;
  /** Of those, covered by a strategy. */
  withStrategy: number;
  /** Of those, with an approved runbook. */
  withRunbook: number;
  roles: number;
  rules: number;
  completedTests: number;
  planVersions: number;
}

export type StageState = 'done' | 'open' | 'warning';

export interface Stage {
  key: string;
  title: string;
  /** Label in the tour, short enough for eight to share one line. */
  short: string;
  intro: string;
  /** Things to think about; what the stage's data answers. */
  questions: string[];
  /** Item kinds edited in the stage (keys of `KINDS`). */
  kinds: string[];
  required: boolean;
  /** Where a bigger view of the stage's data lives. */
  link?: { label: string; page: string };
  state: (f: Facts) => StageState;
}

const ok = (done: boolean, started: boolean): StageState => (done ? 'done' : started ? 'warning' : 'open');

/** The guided workflow, after dra-plan's seven stages (docs/disaster-recovery/workflows). */
export const STAGES: Stage[] = [
  {
    key: 'service', title: 'IT service', short: 'IT service', required: true, kinds: [],
    intro: 'Describe what is recovered, who owns it, and how long it may be down.',
    questions: [
      'Who owns the IT service, and who is the deputy?',
      'How long can the business live without it (MTPD)?',
      'How fast must it be back (RTO), and how much data may be lost (RPO)? RTO must not exceed MTPD.',
    ],
    state: f => ok(f.hasOwner && f.hasObjectives && f.hasMtpd, f.hasOwner || f.hasObjectives || f.hasMtpd),
  },
  {
    key: 'bia', title: 'Business impact', short: 'Impact', required: true, kinds: ['business-impacts'],
    link: { label: 'Open the BIA matrix', page: 'business-impacts' },
    intro: 'Rate what an outage costs each business process, over time.',
    questions: [
      'Which business processes need this service?',
      'After 1 hour, 4 hours, a day: what is lost, in money, law, reputation, safety, customers?',
      'Which data is critical, and which regulation applies?',
    ],
    state: f => ok(f.impacts >= 2, f.impacts > 0),
  },
  {
    key: 'elements', title: 'Elements and dependencies', short: 'Elements', required: true, kinds: ['elements', 'dependencies'],
    link: { label: 'Open the diagram', page: 'diagram' },
    intro: 'Break the service into parts, and say what each part cannot run without.',
    questions: [
      'Which parts does the service consist of (databases, APIs, queues, front ends)?',
      'What does each part depend on: other parts, platforms, suppliers, people?',
      'Is any dependency critical and without its own recovery plan?',
    ],
    state: f => ok(f.elements > 0 && (f.elements === 1 || f.dependencies > 0), f.elements > 0),
  },
  {
    key: 'disruptions', title: 'Disruptions', short: 'Disruptions', required: true, kinds: ['disruptions'],
    link: { label: 'Suggestions from the catalog', page: 'analysis' },
    intro: 'List what can take the service down, rate it, and decide what to do about each.',
    questions: [
      'What could happen: attack, hardware, software, data loss, power, network, supplier, people?',
      'How likely is each, and how severe?',
      'Per disruption: needs DR, covered by high availability, accepted, or degraded operation?',
    ],
    state: f => ok(f.disruptions > 0 && f.undecided === 0, f.disruptions > 0),
  },
  {
    key: 'strategies', title: 'Strategies', short: 'Strategies', required: true, kinds: ['strategies'],
    link: { label: 'Check against the objectives', page: 'analysis' },
    intro: 'Choose how each disruption that needs DR is met, and what recovery time that achieves.',
    questions: [
      'Backup and restore, replication, failover, rebuild from code, degraded mode?',
      'What recovery time and data loss does the strategy really achieve?',
      'Does that meet the objectives? If not, who accepts the gap?',
    ],
    state: f => ok(f.needing === 0 ? f.disruptions > 0 && f.undecided === 0 : f.withStrategy >= f.needing, f.withStrategy > 0),
  },
  {
    key: 'runbooks', title: 'Runbooks', short: 'Runbooks', required: true, kinds: ['runbooks'],
    intro: 'Write the steps that carry out each strategy, so a tired person can follow them.',
    questions: [
      'What are the steps, in order, per phase: activation, recovery, reconstitution?',
      'Who does each step, and how do they know it worked?',
      'Where are the secrets? Reference them; never write them into a step.',
    ],
    state: f => ok(f.needing === 0 ? f.disruptions > 0 && f.undecided === 0 : f.withRunbook >= f.needing, f.withRunbook > 0),
  },
  {
    key: 'people', title: 'People and communication', short: 'People', required: true, kinds: ['roles', 'communication-rules'],
    intro: 'Name who does what, and who is told what, when.',
    questions: [
      'Which roles does a recovery need, who holds each, and who is the deputy?',
      'Who escalates to whom, at which level?',
      'Who tells executives, customers, regulators, staff, and how often?',
    ],
    state: f => ok(f.roles > 0 && f.rules > 0, f.roles > 0 || f.rules > 0),
  },
  {
    key: 'validate', title: 'Test and plan', short: 'Test & plan', required: true, kinds: ['tests', 'action-items'],
    link: { label: 'Open the plan', page: 'plan' },
    intro: 'Exercise the plan, fix what you find, then approve it.',
    questions: [
      'Has the plan been exercised, and was the measured recovery time within the RTO?',
      'What did the exercise show, and who fixes it by when?',
      'Is the plan approved as a version everyone can find?',
    ],
    state: f => ok(f.completedTests > 0 && f.planVersions > 0, f.completedTests > 0 || f.planVersions > 0),
  },
];

/** The first stage that is not done, or the last one. */
export function firstOpen(f: Facts): number {
  const i = STAGES.findIndex(s => s.state(f) !== 'done');
  return i === -1 ? STAGES.length - 1 : i;
}

interface Lists {
  impacts: DrItem[]; elements: DrItem[]; deps: DrItem[]; disr: DrItem[]; strat: DrItem[];
  runbooks: DrItem[]; roles: DrItem[]; rules: DrItem[]; tests: DrItem[]; versions: unknown[];
}

/** Turns the lists of an IT service into the counts the stages judge. */
export function factsOf(
  s: { owner?: string; rtoMinutes?: number | null; rpoMinutes?: number | null; mtpdMinutes?: number | null },
  l: Lists,
): Facts {
  const needing = l.disr.filter(d => d.data['decision'] === 'dr_required');
  const covered = (id: string, items: DrItem[], key: string): boolean =>
    items.some(i => (key === 'disruptionIds'
      ? ((i.data[key] as string[] | undefined) ?? []).includes(id)
      : i.data[key] === id) && (key !== 'disruptionId' || i.data['status'] === 'approved'));
  return {
    hasOwner: !!s.owner?.trim(),
    hasObjectives: s.rtoMinutes != null && s.rpoMinutes != null,
    hasMtpd: s.mtpdMinutes != null,
    impacts: l.impacts.length,
    elements: l.elements.length,
    dependencies: l.deps.length,
    disruptions: l.disr.length,
    undecided: l.disr.filter(d => d.data['decision'] === 'undecided' || !d.data['decision']).length,
    needing: needing.length,
    withStrategy: needing.filter(d => covered(d.id, l.strat, 'disruptionIds')).length,
    withRunbook: needing.filter(d => covered(d.id, l.runbooks, 'disruptionId')).length,
    roles: l.roles.length,
    rules: l.rules.length,
    completedTests: l.tests.filter(t => t.data['status'] === 'completed').length,
    planVersions: l.versions.length,
  };
}
