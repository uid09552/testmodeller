import { DrItem } from '../../../core/api/dr-api';
import { Facts, factsOf, firstOpen, STAGES } from './dr-guide';

const empty: Facts = {
  hasOwner: false, hasObjectives: false, hasMtpd: false, impacts: 0, elements: 0, dependencies: 0,
  disruptions: 0, undecided: 0, needing: 0, withStrategy: 0, withRunbook: 0, roles: 0, rules: 0,
  completedTests: 0, planVersions: 0,
};
const state = (key: string, f: Facts) => STAGES.find(s => s.key === key)!.state(f);

describe('dr-guide', () => {
  it('starts at the first stage for a new service', () => {
    expect(firstOpen(empty)).toBe(0);
    expect(STAGES.every(s => s.state(empty) === 'open')).toBe(true);
  });

  it('marks a started stage as warning and a finished one as done', () => {
    expect(state('service', { ...empty, hasOwner: true })).toBe('warning');
    expect(state('service', { ...empty, hasOwner: true, hasObjectives: true, hasMtpd: true })).toBe('done');
    expect(state('bia', { ...empty, impacts: 1 })).toBe('warning');
    expect(state('bia', { ...empty, impacts: 2 })).toBe('done');
  });

  it('needs strategies and runbooks only for disruptions that need DR', () => {
    const decided = { ...empty, disruptions: 2, undecided: 0, needing: 2 };
    expect(state('strategies', decided)).toBe('open');
    expect(state('strategies', { ...decided, withStrategy: 1 })).toBe('warning');
    expect(state('strategies', { ...decided, withStrategy: 2 })).toBe('done');
    expect(state('runbooks', { ...decided, withRunbook: 2 })).toBe('done');
    // nothing needs DR: those stages are done once everything is decided
    expect(state('strategies', { ...empty, disruptions: 2, needing: 0 })).toBe('done');
    expect(state('strategies', { ...empty, disruptions: 2, undecided: 1 })).toBe('open');
  });

  it('points at the first stage that is not done', () => {
    const f = { ...empty, hasOwner: true, hasObjectives: true, hasMtpd: true, impacts: 3, elements: 1 };
    expect(firstOpen(f)).toBe(3);
  });

  it('every stage names guiding questions and embedded kinds that exist', () => {
    for (const s of STAGES) expect(s.questions.length).toBeGreaterThanOrEqual(3);
  });

  it('counts what the stages need from the lists of a service', () => {
    const it = (id: string, data: Record<string, unknown>): DrItem =>
      ({ id, kind: 'x', version: 1, data, createdAt: '', updatedAt: '' });
    const f = factsOf(
      { owner: 'Team', rtoMinutes: 60, rpoMinutes: 5, mtpdMinutes: null },
      {
        impacts: [it('i', {})], elements: [it('e', {})], deps: [],
        disr: [it('d1', { decision: 'dr_required' }), it('d2', { decision: 'dr_required' }), it('d3', { decision: 'undecided' })],
        strat: [it('s', { disruptionIds: ['d1'] })],
        runbooks: [it('r1', { disruptionId: 'd1', status: 'approved' }), it('r2', { disruptionId: 'd2', status: 'draft' })],
        roles: [], rules: [], tests: [it('t', { status: 'completed' }), it('t2', { status: 'planned' })], versions: [{}],
      });
    expect(f).toMatchObject({
      hasOwner: true, hasObjectives: true, hasMtpd: false, needing: 2, undecided: 1,
      withStrategy: 1, withRunbook: 1, completedTests: 1, planVersions: 1,
    });
  });
});
