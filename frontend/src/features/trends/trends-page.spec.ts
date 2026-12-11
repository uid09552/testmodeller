import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ProjectScope } from '../../core/layout/project-scope';
import { settle } from '../../core/ui/testing';
import { ApiError } from '../../core/api/api-error';
import { OrgApi, TestResultTrends } from '../../core/api/org-api';
import { axeViolations } from '../../testing/axe';
import { ExplorerStore } from '../explorer/state/explorer.store';
import { TrendsPageComponent } from './trends-page';

const trends: TestResultTrends = {
  flakyMinFlips: 2,
  runs: [
    { runId: 'r1', executedAt: '2026-10-01T09:00:00Z', passed: 2, failed: 0, skipped: 0, error: 0, passRate: 1 },
    { runId: 'r2', executedAt: '2026-10-02T09:00:00Z', passed: 1, failed: 1, skipped: 0, error: 0, passRate: 0.5 },
  ],
  flaky: [{ testCaseId: 't1', name: 'Valid login', runs: 3, flips: 2, failures: 1, lastPassed: false }],
  models: [{ modelId: 'm1', name: 'Login flow', assigned: 2, points: [{ runId: 'r1', executed: 2, passed: 2 }] }],
};

describe('TrendsPageComponent', () => {
  async function render(resultTrends: (id: string, runs: number) => Promise<TestResultTrends>, projects = 1) {
    const api = { resultTrends: vi.fn(resultTrends) };
    TestBed.configureTestingModule({
      imports: [TrendsPageComponent],
      providers: [
        provideRouter([]),
        { provide: OrgApi, useValue: api },
        { provide: ProjectScope, useValue: { projectId: signal<string | null>(null) } },
        {
          provide: ExplorerStore,
          useValue: { projects: signal(Array.from({ length: projects }, (_, i) => ({ id: `p${i + 1}`, name: `P${i + 1}`, components: [] }))) },
        },
      ],
    });
    const f = TestBed.createComponent(TrendsPageComponent);
    await settle(f);
    return { f, api };
  }

  it('loads the first project with 30 runs and shows the runs, the flaky table and the models', async () => {
    const { f, api } = await render(async () => trends);
    expect(api.resultTrends).toHaveBeenCalledWith('p1', 30);
    const text = f.nativeElement.textContent as string;
    expect(text).toContain('r2');
    expect(text).toContain('Valid login');
    expect(text).toContain('Login flow');
    expect(f.componentInstance.latest()).toBe(50);
    expect(f.componentInstance.delta()).toBe(-50);
    // Newest run first.
    expect(f.componentInstance.runsNewestFirst()[0].runId).toBe('r2');
  });

  it('reloads when another run window is chosen and ignores a value that is not offered', async () => {
    const { f, api } = await render(async () => trends);
    f.componentInstance.setRuns(10);
    await settle(f);
    expect(api.resultTrends).toHaveBeenLastCalledWith('p1', 10);
    f.componentInstance.setRuns(7);
    expect(f.componentInstance.runCount()).toBe(10);
  });

  it('says so when nothing was imported', async () => {
    const { f } = await render(async () => ({ runs: [], flaky: [], models: [], flakyMinFlips: 2 }));
    expect(f.nativeElement.textContent).toContain('No results imported yet');
  });

  it('shows the error in words and keeps no data', async () => {
    const { f } = await render(async () => { throw new ApiError('Server error', 500); });
    expect(f.componentInstance.data()).toBeNull();
    expect(f.nativeElement.querySelector('tm-message-bar')).not.toBeNull();
  });

  it('has no axe violations', async () => {
    const { f } = await render(async () => trends);
    expect(await axeViolations(f.nativeElement)).toEqual([]);
  });
});
