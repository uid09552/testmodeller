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

  it('groups the pages into five phases and gives every page a direct link in the quick links', () => {
    const el = render();
    expect([...el.querySelectorAll('ol[aria-label="Phases"] .pn__step-title')].map(l => l.textContent?.trim()))
      .toEqual(['Understand', 'Design', 'Define recovery', 'Assign responsibilities', 'Validate']);
    const links = [...el.querySelectorAll('nav[aria-label="Disaster recovery"] mat-nav-list a')];
    expect(links.map(a => a.getAttribute('href')?.split('/').pop())).toEqual([
      'guide', 'business-impacts', 'elements', 'dependencies', 'diagram', 'disruptions', 'strategies', 'runbooks',
      'runs', 'roles', 'communication-rules', 'action-items', 'tests', 'analysis',
    ]);
    expect(links[2].getAttribute('href')).toBe('/disaster-recovery/p1/elements');
  });

  it('keeps Plan as its own item in the bar, with the readiness and the next step beside it', () => {
    const el = render();
    const bar = el.querySelector('.pn__bar')!;
    expect(bar.querySelector('a[href="/disaster-recovery/p1/plan"]')?.textContent).toContain('Plan');
    expect(bar.textContent).toContain('Readiness');
    expect(bar.textContent).toContain('40 %');
    expect(bar.querySelector('a[matButton], a.mat-mdc-button')?.textContent).toContain('Next: ');
    expect(el.querySelector('.pn__step-cell:first-child')?.textContent).toContain('3 steps');
  });

  it('marks the tabs with a status circle: done, started or open, and none where nothing can be completed', () => {
    const el = render();
    const dot = (label: string) => [...el.querySelectorAll('nav mat-nav-list a')].find(a => a.textContent?.includes(label))!
      .querySelector('tm-state-dot')?.className ?? null;
    expect(dot('Elements')).toContain('dot--done');
    expect(dot('Diagram')).toContain('dot--started');
    expect(dot('Roles')).toContain('dot--open');
    expect(dot('Recovery runs')).toBeNull();
  });
});
