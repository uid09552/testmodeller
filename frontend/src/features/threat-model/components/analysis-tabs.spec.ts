import { ControlsTabComponent } from './controls-tab/controls-tab';
import { DescriptionTabComponent } from './description-tab/description-tab';
import { OverviewTabComponent } from './overview-tab/overview-tab';
import { RisksTabComponent } from './risks-tab/risks-tab';
import { ThreatsTabComponent } from './threats-tab/threats-tab';
import { ThreatGridComponent } from './threat-grid/threat-grid';
import { DebugElement } from '@angular/core';
import { By } from '@angular/platform-browser';
import { component, control, summary, threat } from '../testing/fixtures';
import { byText, fieldByLabel, mount, pickOption, typeInto } from '../testing/setup';

const candidate = threat('t1', 1, {
  status: 'candidate', origin: 'rule', title: 'Spoofed caller on Web app → Customer API',
  targets: [{ kind: 'component', id: 'a' }],
  explanation: {
    ruleId: 'SPOOF-BOUNDARY-AUTH', ruleVersion: 1, ruleName: 'Unauthenticated flow into a more trusted zone',
    facts: ['crosses Web app (Internet, trust 0) → Customer API (Internal, trust 3)', 'authentication: unknown'],
    missing: ['Document the authentication method to confirm or dismiss.'],
    recommendations: ['Service authentication'],
  },
});

describe('analysis tabs', () => {
  afterEach(() => vi.restoreAllMocks());

  describe('Threats', () => {
    beforeEach(() => localStorage.clear());

    /** Waits until the grid has loaded, then answers the rows it shows (AG Grid renders outside Angular). */
    async function gridRows(h: { root: HTMLElement; settle(): Promise<void> }, min = 1): Promise<HTMLElement[]> {
      for (let i = 0; i < 100; i++) {
        const rows = [...h.root.querySelectorAll<HTMLElement>('.ag-center-cols-container .ag-row')]
          .filter(r => !r.classList.contains('ag-row-loading') && r.textContent?.trim());
        if (rows.length >= min) return rows;
        await new Promise(r => setTimeout(r, 10));
        await h.settle();
      }
      return [];
    }
    const grid = (h: { fixture: { debugElement: DebugElement } }) =>
      h.fixture.debugElement.query(By.directive(ThreatGridComponent)).componentInstance as ThreatGridComponent;
    const dblclick = (row: HTMLElement) => row.querySelector('.ag-cell')!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));

    it('labels candidates and explains why they were suggested', async () => {
      const h = await mount(ThreatsTabComponent, api => {
        api.data.components = [component('a', 'Customer API')];
        api.data.threats = [candidate, threat('t2', 2, { title: 'Open one' })];
      });
      const rows = await gridRows(h, 2);
      expect(rows[0].textContent).toContain('◌ Candidate');
      expect(rows[0].textContent).toContain('Customer API');
      expect(h.root.textContent).toContain('2 threats');
      dblclick(rows[0]);
      await h.settle();
      const why = h.root.querySelector('[aria-label="Why this was suggested"]')!;
      expect(why.textContent).toContain('Unauthenticated flow into a more trusted zone');
      expect(why.textContent).toContain('trust 0');
      expect(why.textContent).toContain('authentication: unknown');
      expect(why.textContent).toContain('Document the authentication method to confirm or dismiss.');
    });

    it('creates a planned control from a recommendation, linked to the threat', async () => {
      const h = await mount(ThreatsTabComponent, api => {
        api.data.components = [component('a', 'Customer API')];
        api.data.threats = [candidate];
      });
      grid(h).open.emit(candidate);
      await h.settle();
      byText(h.root, 'button', 'Add as control').click();
      await h.settle();
      expect(h.api.writes('createItem')[0].args).toEqual(['controls', expect.objectContaining({
        name: 'Service authentication', status: 'planned', threatIds: ['t1'],
      })]);
    });

    it('suggests threats and says what happened', async () => {
      const h = await mount(ThreatsTabComponent, api => { api.suggestResult = { rulesetVersion: 1, created: [candidate], skipped: 0 }; });
      byText(h.root, 'button', 'Suggest threats').click();
      await h.settle();
      expect(h.root.querySelector('[role="status"]')?.textContent).toContain('1 candidate threat(s) suggested');
      h.api.suggestResult = { rulesetVersion: 1, created: [], skipped: 1 };
      byText(h.root, 'button', 'Suggest threats').click();
      await h.settle();
      expect(h.root.querySelector('[role="status"]')?.textContent).toContain('No new candidates');
    });

    it('confirms several candidates at once and asks why when dismissing', async () => {
      const h = await mount(ThreatsTabComponent, api => {
        api.data.threats = [candidate, threat('t2', 2, { status: 'candidate', origin: 'rule' })];
      });
      expect(byText<HTMLButtonElement>(h.root, 'button', 'Confirm').disabled).toBe(true);
      grid(h).checkedChange.emit(['t1', 't2']);
      await h.settle();
      expect(h.root.textContent).toContain('2 selected');
      byText(h.root, 'button', 'Confirm').click();
      await h.settle();
      expect(h.api.writes('bulkThreatStatus')[0].args).toEqual([['t1', 't2'], 'open', undefined]);

      grid(h).checkedChange.emit(['t1', 't2']);
      await h.settle();
      h.confirm.reasonAnswer = null;
      byText(h.root, 'button', 'Dismiss').click();
      await h.settle();
      expect(h.confirm.reason).toHaveBeenCalledWith('Dismiss 2 threats', expect.any(String), 'Dismiss', 'Reason for dismissing');
      expect(h.api.writes('bulkThreatStatus')).toHaveLength(1);
      h.confirm.reasonAnswer = 'behind CDN';
      byText(h.root, 'button', 'Dismiss').click();
      await h.settle();
      expect(h.api.writes('bulkThreatStatus')[1].args).toEqual([['t1', 't2'], 'dismissed', 'behind CDN']);
    });

    it('filters on the server, by target as the diagram badge asks', async () => {
      const h = await mount(ThreatsTabComponent, api => {
        api.data.components = [component('a', 'API'), component('b', 'DB')];
        api.data.threats = [
          threat('t1', 1, { targets: [{ kind: 'component', id: 'a' }] }),
          threat('t2', 2, { targets: [{ kind: 'component', id: 'b' }] }),
        ];
      }, { targetId: 'b' });
      const rows = await gridRows(h);
      await h.settle();
      expect(rows).toHaveLength(1);
      expect(rows[0].textContent).toContain('THR-2');
      const pages = h.api.calls.filter(c => c.op === 'threatPage');
      expect(pages.at(-1)!.args[0]).toEqual(expect.objectContaining({ target: 'b' }));
      expect(h.root.textContent).toContain('1 of 2 threats');
      byText(h.root, 'button', 'Clear filters').click();
      await h.settle();
      expect(await gridRows(h, 2)).toHaveLength(2);
    });

    it('searches after a pause in typing and remembers the filters', async () => {
      const h = await mount(ThreatsTabComponent, api => { api.data.threats = [threat('t1', 1)]; });
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      try {
        typeInto(h.root, 'Search threats', 'tok');
        typeInto(h.root, 'Search threats', 'token');
        vi.advanceTimersByTime(300);
        h.fixture.detectChanges();
        expect(h.fixture.componentInstance.filters().q).toBe('token');
        expect(JSON.parse(localStorage.getItem('tm.threats-tab.v1')!).filters.q).toBe('token');
      } finally {
        vi.useRealTimers();
      }
    });

    it('groups threats with a header per group', async () => {
      const h = await mount(ThreatsTabComponent, api => {
        api.data.threats = [threat('t1', 1, { status: 'open' }), threat('t2', 2, { status: 'candidate' })];
      });
      await pickOption(h.fixture, 'Group by', 'Status');
      await h.settle();
      const rows = await gridRows(h, 2);
      const headers = h.root.querySelectorAll<HTMLButtonElement>('.tg-group__toggle');
      expect(headers.length).toBe(2);
      expect(headers[0].getAttribute('aria-expanded')).toBe('true');
      expect(rows.length).toBeGreaterThanOrEqual(2);
      expect(h.api.calls.some(c => c.op === 'threatGroups' && c.args[0] === 'status')).toBe(true);
    });

    it('says when the threats could not be loaded and tries again', async () => {
      const h = await mount(ThreatsTabComponent, api => { api.data.threats = [threat('t1', 1)]; });
      await gridRows(h);
      const real = h.api.threatPage.bind(h.api);
      h.api.threatPage = vi.fn(async () => { throw new Error('offline'); });
      grid(h).retry();
      for (let i = 0; i < 50 && !h.root.querySelector('tm-message-bar'); i++) {
        await new Promise(r => setTimeout(r, 10));
        await h.settle();
      }
      expect(h.root.textContent).toContain('The threats could not be loaded.');
      h.api.threatPage = real;
      byText(h.root, 'button', 'Try again').click();
      await h.settle();
      expect(await gridRows(h)).toHaveLength(1);
      await h.settle();
      expect(h.root.textContent).not.toContain('could not be loaded');
    });

    it('marks threats without controls', async () => {
      const h = await mount(ThreatsTabComponent, api => {
        api.data.threats = [threat('t1', 1, { flags: ['no-control'] }), threat('t2', 2, { flags: ['planned-controls-only'] })];
      });
      await gridRows(h, 2);
      expect(h.root.textContent).toContain('No control');
      expect(h.root.textContent).toContain('Controls planned only');
    });
  });

  describe('Risks', () => {
    const rated = [
      threat('t1', 1, { current: { likelihood: 4, impact: 5 }, currentScore: 20, currentLevel: 'critical', inherent: { likelihood: 5, impact: 5 }, inherentScore: 25, inherentLevel: 'critical' }),
      threat('t2', 2, { current: { likelihood: 2, impact: 2 }, currentScore: 4, currentLevel: 'low', dueDate: '2026-01-01', flags: ['overdue'], treatment: 'mitigate' }),
      threat('t3', 3, { status: 'dismissed', current: { likelihood: 4, impact: 5 } }),
    ];

    it('counts open and accepted threats per cell and filters the register by cell', async () => {
      const h = await mount(RisksTabComponent, api => { api.data.threats = rated; });
      const cell = h.root.querySelector<HTMLButtonElement>('button[aria-label^="Likelihood 4 Likely, impact 5 Severe"]')!;
      expect(cell.getAttribute('aria-label')).toBe('Likelihood 4 Likely, impact 5 Severe, Critical, 1 threat');
      cell.click();
      await h.settle();
      const rows = h.root.querySelectorAll('.rt__register tbody tr');
      expect(rows).toHaveLength(1);
      expect(rows[0].textContent).toContain('THR-1');
    });

    it('switches the matrix to the inherent rating', async () => {
      const h = await mount(RisksTabComponent, api => { api.data.threats = rated; });
      byText(h.root, 'mat-button-toggle button', 'Inherent').click();
      await h.settle();
      expect(h.root.querySelector('button[aria-label^="Likelihood 5 Almost certain, impact 5"]')!.getAttribute('aria-label')).toContain('1 threat');
    });

    it('marks overdue threats', async () => {
      const h = await mount(RisksTabComponent, api => { api.data.threats = rated; });
      expect(h.root.textContent).toContain('⚠ Overdue');
    });

    it('asks for a rationale and an approver to accept a risk', async () => {
      const h = await mount(RisksTabComponent, api => { api.data.threats = rated; });
      h.root.querySelector<HTMLElement>('.rt__register tbody .et__open')!.click();
      await h.settle();
      await pickOption(h.fixture, 'Treatment', 'Accept');
      await h.settle();
      expect(fieldByLabel(h.root, 'Why the risk is accepted')).not.toBeNull();
      expect(fieldByLabel(h.root, 'Accepted by')).not.toBeNull();
    });

    it('shows why changed levels were rejected', async () => {
      const h = await mount(RisksTabComponent);
      byText(h.root, 'button', 'Change levels').click();
      await h.settle();
      h.api.failNext = { status: 422, message: 'thresholds: score 9 has no level' };
      byText(h.root, 'button', 'Save levels').click();
      await h.settle();
      expect(h.root.querySelector('.rt__error')?.textContent).toContain('score 9 has no level');
    });

    it('exports the register as CSV', async () => {
      const h = await mount(RisksTabComponent, api => { api.data.threats = rated; });
      const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x');
      vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
      byText(h.root, 'button', 'Export CSV').click();
      const blob = create.mock.calls[0][0] as Blob;
      const text = await blob.text();
      expect(text.split('\r\n')[0]).toContain('inherentScore');
      expect(text).toContain('THR-1');
      expect(text).not.toContain('THR-3');
    });
  });

  describe('Controls', () => {
    it('filters controls without tests and shows the verification date', async () => {
      const h = await mount(ControlsTabComponent, api => {
        api.data.controls = [
          control('c1', 1, { securityTestIds: ['s1'], status: 'verified', verifiedAt: '2026-10-10T08:00:00Z' }),
          control('c2', 2),
        ];
      });
      expect(h.root.textContent).toContain('Verified (2026-10-10)');
      await pickOption(h.fixture, 'Coverage gap', 'Without tests');
      await h.settle();
      const rows = h.root.querySelectorAll('tbody tr');
      expect(rows).toHaveLength(1);
      expect(rows[0].textContent).toContain('CTL-2');
    });

    it('links a control to threats', async () => {
      const h = await mount(ControlsTabComponent, api => { api.data.threats = [threat('t1', 1)]; });
      byText(h.root, 'button', 'Add control').click();
      await h.settle();
      typeInto(h.root, 'Name', 'Object-level authorization');
      byText(h.root, 'mat-checkbox', 'THR-1').querySelector<HTMLInputElement>('input')!.click();
      await h.settle();
      byText(h.root, 'button', 'Save').click();
      await h.settle();
      expect(h.api.writes('createItem')[0].args[1]).toEqual(expect.objectContaining({
        name: 'Object-level authorization', threatIds: ['t1'], status: 'planned',
      }));
    });
  });

  describe('Overview', () => {
    it('shows the counts and links gaps to their item', async () => {
      const h = await mount(OverviewTabComponent, api => {
        api.summaryValue = summary({
          components: 4, crossings: 1, threatsByStatus: { open: 3 }, openByLevel: { critical: 1 },
          threatsWithoutControl: [{ id: 't9', label: 'THR-9 Unprotected' }], controlsVerifiedRatio: 0.5,
        });
      });
      expect(h.root.textContent).toContain('Open threats');
      expect(byText(h.root, 'tm-kpi', 'Controls verified').textContent).toContain('50%');
      byText(h.root, 'button', 'THR-9 Unprotected').click();
      expect(h.nav.go).toHaveBeenCalledWith('threats', { select: 't9' });
    });

    it('prompts for the first component of an empty model', async () => {
      const h = await mount(OverviewTabComponent);
      const empty = h.root.querySelector('tm-empty-state')!;
      expect(empty.textContent).toContain('Nothing modelled yet');
      expect(byText(empty as HTMLElement, 'button', 'Register the first component')).not.toBeNull();
      expect(h.root.querySelector('[role="alert"]')).toBeNull();
    });

  });

  describe('Description', () => {
    it('has the name and the four sections in roomy, growing fields, and no summary', async () => {
      const h = await mount(DescriptionTabComponent);
      for (const label of ['Name', 'Scope', 'Objectives', 'Assumptions', 'Exclusions']) {
        expect(fieldByLabel(h.root, label), label).not.toBeNull();
      }
      const area = fieldByLabel(h.root, 'Scope')!.querySelector('textarea')!;
      expect(area.classList.contains('cdk-textarea-autosize')).toBe(true);
      expect(h.root.querySelector('tm-kpi')).toBeNull();
    });

    it('saves the description fields', async () => {
      const h = await mount(DescriptionTabComponent);
      typeInto(h.root, 'Assumptions', 'TLS everywhere');
      await h.settle();
      byText(h.root, 'button', 'Save description').click();
      await h.settle();
      expect(h.api.writes('update')[0].args[2]).toEqual(expect.objectContaining({ assumptions: 'TLS everywhere' }));
      expect(h.root.textContent).toContain('Saved.');
    });

    it('does not save without a name and says what to do', async () => {
      const h = await mount(DescriptionTabComponent);
      typeInto(h.root, 'Name', '');
      await h.settle();
      byText(h.root, 'button', 'Save description').click();
      await h.settle();
      expect(h.api.writes('update')).toHaveLength(0);
      expect(h.root.textContent).toContain('Enter a name for the threat model.');
    });
  });
});

