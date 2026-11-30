import { Facts } from './dr-guide';
import { DR_PAGES, DR_PHASES, DR_TABS, drTabAttention, drPageOf, drTabState } from './dr-menu';

const facts = (over: Partial<Facts> = {}): Facts => ({
  hasOwner: false, hasObjectives: false, hasMtpd: false, impacts: 0, elements: 0, dependencies: 0, disruptions: 0,
  undecided: 0, needing: 0, withStrategy: 0, withRunbook: 0, roles: 0, rules: 0, completedTests: 0, planVersions: 0,
  ...over,
});

describe('DR tabs', () => {
  it('are one flat list in the order a plan is built, guide first, without duplicates', () => {
    expect(DR_TABS.map(t => t.key)).toEqual([
      'guide', 'business-impacts', 'elements', 'dependencies', 'diagram', 'disruptions', 'strategies', 'runbooks',
      'runs', 'roles', 'communication-rules', 'tests', 'action-items', 'analysis', 'plan',
    ]);
    expect(DR_PAGES).toBe(DR_TABS);
  });

  it('reads the page from a URL', () => {
    expect(drPageOf('/disaster-recovery/p1/guide/bia')).toBe('guide');
    expect(drPageOf('/disaster-recovery/p1/runs?x=1')).toBe('runs');
    expect(drPageOf('/explorer')).toBeNull();
  });

  describe('status', () => {
    it('is open for an empty plan, with nothing to complete on runs and action items', () => {
      const f = facts();
      expect(drTabState('guide', f, 0)).toBe('open');
      expect(drTabState('elements', f, 0)).toBe('open');
      expect(drTabState('plan', f, 0)).toBe('open');
      expect(drTabState('runs', f, 0)).toBeNull();
      expect(drTabState('action-items', f, 0)).toBeNull();
    });

    it('is done when what the page is for exists, started when only part of it does', () => {
      expect(drTabState('elements', facts({ elements: 2 }), 40)).toBe('done');
      expect(drTabState('diagram', facts({ elements: 2 }), 40)).toBe('started');
      expect(drTabState('diagram', facts({ elements: 2, dependencies: 1 }), 40)).toBe('done');
      expect(drTabState('roles', facts({ roles: 1 }), 40)).toBe('done');
      expect(drTabState('plan', facts({ planVersions: 1 }), 40)).toBe('done');
      expect(drTabState('guide', facts({ hasOwner: true }), 10)).toBe('started');
    });

    it('judges the analysis by the readiness score, and has none until it is read', () => {
      expect(drTabState('analysis', facts(), null)).toBeNull();
      expect(drTabState('analysis', facts(), 0)).toBe('open');
      expect(drTabState('analysis', facts(), 55)).toBe('started');
      expect(drTabState('analysis', facts(), 100)).toBe('done');
    });
  });

  it('puts every page but Plan in exactly one phase', () => {
    const keys = DR_PHASES.flatMap(p => p.items.map(i => i.key));
    expect(new Set(keys).size).toBe(keys.length);
    expect([...keys].sort()).toEqual(DR_TABS.map(t => t.key).filter(k => k !== 'plan').sort());
  });

  it('flags what needs a decision or work: undecided disruptions, missing strategies and runbooks', () => {
    const f = { undecided: 2, needing: 3, withStrategy: 1, withRunbook: 0 } as never;
    expect(drTabAttention('disruptions', f)).toBe(true);
    expect(drTabAttention('strategies', f)).toBe(true);
    expect(drTabAttention('runbooks', f)).toBe(true);
    expect(drTabAttention('elements', f)).toBe(false);
    const ok = { undecided: 0, needing: 1, withStrategy: 1, withRunbook: 1 } as never;
    expect(['disruptions', 'strategies', 'runbooks'].some(k => drTabAttention(k, ok))).toBe(false);
  });
});
