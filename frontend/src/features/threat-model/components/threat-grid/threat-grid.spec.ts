import { TestBed } from '@angular/core/testing';
import { ThreatModelApi } from '../../../../core/api/threat-model-api';
import { FakeThreatModelApi, threat } from '../../testing/fixtures';
import { ThreatGridComponent } from './threat-grid';
import { NO_FILTERS } from './threat-grid-source';
import { axeViolations } from '../../../../testing/axe';

/** AG Grid is imported on first use and axe walks the whole grid; both take longer than the default 5 s on a cold run. */
const AXE_TIMEOUT = 20_000;

async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 100 && !check(); i++) await new Promise(r => setTimeout(r, 10));
}

describe('ThreatGridComponent', () => {
  beforeEach(() => localStorage.clear());

  async function mount(prepare: (api: FakeThreatModelApi) => void, groupBy: string | null = null) {
    const api = new FakeThreatModelApi();
    prepare(api);
    TestBed.configureTestingModule({ providers: [{ provide: ThreatModelApi, useValue: api }] });
    const f = TestBed.createComponent(ThreatGridComponent);
    f.componentRef.setInput('threatModelId', 'tm1');
    f.componentRef.setInput('filters', NO_FILTERS);
    f.componentRef.setInput('groupBy', groupBy);
    f.componentRef.setInput('targetText', () => 'API');
    const totals: number[] = [];
    f.componentInstance.totalChange.subscribe(n => totals.push(n));
    f.detectChanges();
    await until(() => totals.length > 0);
    return { f, api, totals };
  }

  it('loads the first block from the server and reports the total', async () => {
    const { api, totals } = await mount(a => {
      a.data.threats = Array.from({ length: 250 }, (_, i) => threat(`t${i}`, i + 1));
    });
    expect(totals.at(-1)).toBe(250);
    const first = api.calls.find(c => c.op === 'threatPage')!.args[0] as Record<string, string>;
    expect(first).toEqual(expect.objectContaining({ offset: '0', limit: '100' }));
  });

  it('asks for the groups and loads a group with its filter', async () => {
    const { api, totals } = await mount(a => {
      a.data.threats = [threat('t1', 1, { status: 'open' }), threat('t2', 2, { status: 'candidate' })];
    }, 'status');
    expect(totals.at(-1)).toBe(2);
    expect(api.calls.find(c => c.op === 'threatGroups')!.args[0]).toBe('status');
    await until(() => api.calls.some(c => c.op === 'threatPage'));
    const pages = api.calls.filter(c => c.op === 'threatPage').map(c => (c.args[0] as Record<string, string>)['status']);
    expect(pages.sort()).toEqual(['candidate', 'open']);
  });

  it('has no axe violations with rows shown', async () => {
    const { f, totals } = await mount(a => {
      a.data.threats = [threat('t1', 1), threat('t2', 2)];
    });
    expect(totals.at(-1)).toBe(2);
    await until(() => f.nativeElement.querySelectorAll('[role="row"]').length > 1);
    expect(f.nativeElement.querySelectorAll('[role="row"]').length).toBeGreaterThan(1);
    expect(await axeViolations(f.nativeElement)).toEqual([]);
  }, AXE_TIMEOUT);

  it('has no axe violations with the rows grouped', async () => {
    const { f, totals } = await mount(a => {
      a.data.threats = [threat('t1', 1, { status: 'open' }), threat('t2', 2, { status: 'candidate' })];
    }, 'status');
    expect(totals.at(-1)).toBe(2);
    await until(() => f.nativeElement.querySelectorAll('[role="row"]').length > 2);
    expect(await axeViolations(f.nativeElement)).toEqual([]);
  }, AXE_TIMEOUT);
});
