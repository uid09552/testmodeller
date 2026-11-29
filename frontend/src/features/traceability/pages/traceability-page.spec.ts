import { CUSTOM_ELEMENTS_SCHEMA, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { Traceability, TraceabilityApi, TraceQuery } from '../../../core/api/traceability-api';
import { ExplorerStore } from '../../explorer/state/explorer.store';
import { TraceabilityPageComponent } from './traceability-page';
import { IxModule } from '@siemens/ix-angular';

// Importing iX registers its custom elements, which upgrade in jsdom and observe
// visibility, an API jsdom does not have.
beforeAll(() => {
  class NoIntersectionObserver {
    observe(): void { /* jsdom has no layout */ }
    unobserve(): void { /* nothing observed */ }
    disconnect(): void { /* nothing observed */ }
    takeRecords(): [] { return []; }
  }
  (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver ??= NoIntersectionObserver;
});

const TRACE: Traceability = {
  items: [
    {
      backlogUrl: 'https://jira.example/TM-1',
      testCases: [
        { id: 'a', name: 'Valid login', featureId: 'f1', componentId: 'c1',
          implementationUrl: 'https://git.example/login.spec.ts',
          elements: [{ modelId: 'm', stateId: 's' }] },
        { id: 'b', name: 'Wrong password', featureId: 'f1', componentId: 'c1', elements: [] },
      ],
    },
    {
      backlogUrl: 'javascript:alert(1)',
      testCases: [{ id: 'c', name: 'Odd', featureId: 'f1', componentId: 'c1', elements: [] }],
    },
  ],
  untraced: [{ id: 'd', name: 'Orphan', featureId: 'f1', componentId: 'c1', elements: [] }],
  requirements: [
    { requirement: 'REQ-1', taggedElements: [{ modelId: 'm', stateId: 's' }], testCaseIds: ['a'] },
    { requirement: 'https://jira.example/TM-9', taggedElements: [{ modelId: 'm', transitionId: 't' }, { modelId: 'm', stateId: 's' }], testCaseIds: [] },
  ],
  summary: { backlogItems: 2, testCases: 4, untraced: 1, unimplemented: 2, noElements: 1, untestedRequirements: 1 },
};

/** What an iX field does when the user changes it: a `valueChange` event with the new value. */
function change(el: Element, value: string): void {
  el.dispatchEvent(new CustomEvent('valueChange', { detail: value }));
}

describe('TraceabilityPageComponent', () => {
  let queries: { projectId: string; query: TraceQuery }[];
  let root: HTMLElement;
  let fixture: ReturnType<typeof TestBed.createComponent<TraceabilityPageComponent>>;

  async function settle(): Promise<void> {
    await fixture.whenStable();
    fixture.detectChanges();
  }

  beforeEach(async () => {
    queries = [];
    const projects = signal([{
      id: 'p1', name: 'Shop', expanded: true,
      components: [{
        id: 'c1', name: 'Auth', expanded: true,
        features: [{ id: 'f1', name: 'Login', description: '', models: [], expanded: true }],
      }],
    }]);
    TestBed.overrideComponent(TraceabilityPageComponent, {
      remove: { imports: [IxModule] },
      add: { schemas: [CUSTOM_ELEMENTS_SCHEMA] },
    });
    await TestBed.configureTestingModule({
      imports: [TraceabilityPageComponent],
      providers: [
        provideRouter([]),
        { provide: ExplorerStore, useValue: { projects } },
        {
          provide: TraceabilityApi,
          useValue: {
            get: async (projectId: string, query: TraceQuery) => {
              queries.push({ projectId, query });
              return TRACE;
            },
          },
        },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(TraceabilityPageComponent);
    fixture.detectChanges();
    await settle();
    root = fixture.nativeElement;
  });

  it('loads the first project and groups test cases under their backlog item', () => {
    expect(queries[0]).toEqual({ projectId: 'p1', query: expect.objectContaining({}) });
    expect(root.textContent).toContain('Valid login');
    expect(root.textContent).toContain('Wrong password');
    const cell = root.querySelector<HTMLTableCellElement>('td.item')!;
    expect(cell.rowSpan).toBe(2);
  });

  it('names component and feature, and flags a missing implementation', () => {
    expect(root.textContent).toContain('Auth › Login');
    expect(root.textContent).toContain('Not implemented');
  });

  it('opens links in a new tab without handing over the opener', () => {
    const link = root.querySelector<HTMLAnchorElement>('a[href="https://git.example/login.spec.ts"]')!;
    expect(link.target).toBe('_blank');
    expect(link.rel).toContain('noopener');
    expect(link.rel).toContain('noreferrer');
  });

  it('does not make a link of a URL that is not http(s)', () => {
    expect(root.querySelector('a[href^="javascript:"]')).toBeNull();
    expect(root.textContent).toContain('javascript:alert(1)');
  });

  it('opens a test case in the editor through the test cases page', () => {
    const link = root.querySelector<HTMLAnchorElement>('a[href*="/test-cases"]')!;
    expect(link.getAttribute('href')).toBe('/test-cases?open=a');
  });

  it('flags a backlog item that covers no model element, and untraced test cases', () => {
    expect(root.textContent).toContain('No model element');
    expect(root.textContent).toContain('No backlog item');
    expect(root.textContent).toContain('Orphan');
  });

  it('narrows by search text', async () => {
    change(root.querySelector('ix-input[label="Search"]')!, 'wrong');
    await settle();
    expect(root.textContent).toContain('Wrong password');
    expect(root.textContent).not.toContain('Valid login');
    expect(root.textContent).not.toContain('Orphan');
  });

  it('asks the server for the chosen gap', async () => {
    change(root.querySelector('ix-select[label="Gap"]')!, 'unimplemented');
    await settle();
    expect(queries.at(-1)?.query.gap).toBe('unimplemented');
  });

  it('shows the gap counts on the gaps tab and selects a gap', async () => {
    const tab = root.querySelector('ix-tab-item[tabKey="gaps"], ix-tab-item[tabkey="gaps"]') as
      (HTMLElement & { counter?: number }) | null;
    expect(tab?.counter).toBe(5);
    root.querySelector('ix-tabs')!.dispatchEvent(new CustomEvent('tabChange', { detail: 'gaps' }));
    await settle();
    expect(queries.at(-1)?.query.gap).toBe('untraced');
    const radios = [...root.querySelectorAll<HTMLElement & { label?: string }>('ix-radio-group ix-radio')];
    expect(radios.map(r => r.label)).toEqual([
      'No backlog item (1)', 'No implementation (2)', 'No model element (1)',
    ]);
    change(root.querySelector('ix-radio-group')!, 'no-elements');
    await settle();
    expect(queries.at(-1)?.query.gap).toBe('no-elements');
  });

  it('narrows to a component and a feature', async () => {
    change(root.querySelector('ix-select[label="Component"]')!, 'c1');
    await settle();
    expect(queries.at(-1)?.query.componentId).toBe('c1');
    change(root.querySelector('ix-select[label="Feature"]')!, 'f1');
    await settle();
    expect(queries.at(-1)?.query.featureId).toBe('f1');
  });

  it('lists the requirements tagged on model elements, flags the untested one and counts them', async () => {
    const section = root.querySelector<HTMLTableElement>('table[aria-labelledby="req-title"]')!;
    const rows = [...section.querySelectorAll('tbody tr')];
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain('REQ-1');
    expect(rows[0].textContent).toContain('Valid login');
    expect(rows[1].querySelector('ix-pill')?.textContent).toContain('No test case');
    expect(root.querySelector('ix-kpi[label="Requirements without a test"]')).not.toBeNull();
    expect(root.querySelector('a[href="https://jira.example/TM-9"]')).not.toBeNull();

    change(root.querySelector('ix-input[label="Search"]')!, 'req-1');
    await settle();
    expect(section.querySelectorAll('tbody tr')).toHaveLength(1);
  });
});
