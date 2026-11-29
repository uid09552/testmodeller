import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ExplorerStore } from '../../explorer/state/explorer.store';
import { Facts } from '../state/dr-guide';
import { DrContext } from '../state/dr-context';
import { DrShellComponent } from './dr-shell';

const facts: Facts = {
  hasOwner: true, hasObjectives: true, hasMtpd: true, impacts: 1, elements: 3, dependencies: 0, disruptions: 0,
  undecided: 0, needing: 0, withStrategy: 0, withRunbook: 0, roles: 0, rules: 0, completedTests: 0, planVersions: 0,
};

describe('DrShellComponent', () => {
  function render() {
    TestBed.configureTestingModule({
      imports: [DrShellComponent],
      providers: [
        provideRouter([]),
        { provide: ExplorerStore, useValue: { select: vi.fn() } },
        {
          provide: DrContext,
          useValue: {
            selected: signal({ id: 'p1', name: 'Shop', criticality: 'tier1', owner: 'Platform team' }),
            error: signal(null), facts: signal(facts), readiness: signal({ score: 40, gaps: [] }),
            setProject: vi.fn(), load: vi.fn(), reloadFacts: vi.fn(async () => undefined),
          },
        },
      ],
    });
    const f = TestBed.createComponent(DrShellComponent);
    f.detectChanges();
    return f.nativeElement as HTMLElement;
  }

  it('shows the service on one bar with the name, tier, owner and a link back to the Explorer', () => {
    const bar = render().querySelector('.shell__bar')!;
    expect(bar.textContent).toContain('Shop');
    expect(bar.textContent).toContain('Owner: Platform team');
    expect(bar.querySelector('a[href="/explorer"]')?.textContent).toContain('Explore projects');
  });

  it('has a tab for every page, in one flat order, each linking into the project', () => {
    const tabs = [...render().querySelectorAll('nav[aria-label="Disaster recovery"] a')];
    expect(tabs.map(a => a.textContent?.replace(/\(.*?\)/g, '').trim())).toEqual([
      'Guide', 'Business impact', 'Elements', 'Dependencies', 'Diagram', 'Disruptions', 'Strategies', 'Runbooks',
      'Recovery runs', 'Roles', 'Communication rules', 'DR tests', 'Action items', 'Analysis', 'Plan',
    ]);
    expect(tabs[2].getAttribute('href')).toBe('/disaster-recovery/p1/elements');
  });

  it('marks the tabs with a status circle: done, started or open, and none where nothing can be completed', () => {
    const el = render();
    const dot = (label: string) => [...el.querySelectorAll('nav a')].find(a => a.textContent?.includes(label))!
      .querySelector('tm-state-dot')?.className ?? null;
    expect(dot('Elements')).toContain('dot--done');
    expect(dot('Diagram')).toContain('dot--started');
    expect(dot('Roles')).toContain('dot--open');
    expect(dot('Recovery runs')).toBeNull();
  });
});
