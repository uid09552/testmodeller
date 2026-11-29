import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ProjectScope } from '../../core/layout/project-scope';
import { settle } from '../../core/ui/testing';
import { ApiError } from '../../core/api/api-error';
import { OrgApi } from '../../core/api/org-api';
import { ExplorerProject, ExplorerStore } from '../explorer/state/explorer.store';
import { CoverageDashboardComponent } from './coverage-dashboard';

const project = (id: string, models: string[]): ExplorerProject => ({
  id, name: `Project ${id}`, expanded: true,
  components: [{
    id: `${id}-c`, name: 'Checkout', expanded: true,
    features: [{
      id: `${id}-f`, name: 'Cart', description: '', expanded: true,
      models: models.map(m => ({ id: m, name: `Model ${m}`, status: 'draft' as const, states: 2, transitions: 1 })),
    }],
  }],
});

describe('CoverageDashboardComponent', () => {
  async function render(projects: ExplorerProject[], coverage: (id: string) => Promise<unknown>) {
    const api = { modelCoverage: vi.fn(coverage) };
    TestBed.configureTestingModule({
      imports: [CoverageDashboardComponent],
      providers: [
        provideRouter([]),
        { provide: OrgApi, useValue: api },
        { provide: ExplorerStore, useValue: { projects: signal(projects) } },
      ],
    });
    const f = TestBed.createComponent(CoverageDashboardComponent);
    await settle(f);
    return { f, api };
  }

  it('loads each model of the first project and shows real coverage', async () => {
    const { f, api } = await render([project('p1', ['m1', 'm2']), project('p2', ['m3'])], async id =>
      id === 'm1'
        ? { states: { covered: 2, total: 2 }, transitions: { covered: 1, total: 1 } }
        : { states: { covered: 0, total: 2 }, transitions: { covered: 0, total: 1 } });

    expect(api.modelCoverage.mock.calls.map(c => c[0])).toEqual(['m1', 'm2']);
    const c = f.componentInstance;
    expect(c.totals()).toMatchObject({ models: 2, covered: 1, untested: 1, failed: 0 });
    expect(c.statePct()).toBe(50);
    const text = f.nativeElement.textContent as string;
    expect(text).toContain('Model m1');
    expect(text).toContain('Covered');
    expect(text).toContain('Not covered');
    expect(text).toContain('2 states, 1 transition uncovered');
    expect(text).not.toContain('Login Flow');
  });

  it('follows the project chosen in the left drawer', async () => {
    const { f, api } = await render([project('p1', ['m1']), project('p2', ['m3'])], async () =>
      ({ states: { covered: 1, total: 2 }, transitions: { covered: 0, total: 1 } }));
    TestBed.inject(ProjectScope).projectId.set('p2');
    await settle(f);
    expect(api.modelCoverage).toHaveBeenLastCalledWith('m3');
    expect(f.componentInstance.rows().map(r => r.modelId)).toEqual(['m3']);
  });

  it('reports a model whose coverage failed and keeps the rest', async () => {
    const { f } = await render([project('p1', ['m1', 'm2'])], async id => {
      if (id === 'm2') throw new ApiError('internal error', 500);
      return { states: { covered: 1, total: 1 }, transitions: { covered: 1, total: 1 } };
    });
    f.detectChanges();
    expect(f.componentInstance.totals().failed).toBe(1);
    expect(f.nativeElement.textContent).toContain('could not be');
  });

  it('shows an empty state without projects', async () => {
    const { f, api } = await render([], async () => ({}));
    expect(api.modelCoverage).not.toHaveBeenCalled();
    expect(f.nativeElement.querySelector('tm-empty-state')).not.toBeNull();
  });
});
