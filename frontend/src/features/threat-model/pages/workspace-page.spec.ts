import { CUSTOM_ELEMENTS_SCHEMA, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, ParamMap, provideRouter, Router } from '@angular/router';
import { IxModule } from '@siemens/ix-angular';
import { BehaviorSubject } from 'rxjs';
import { ThreatModelApi } from '../../../core/api/threat-model-api';
import { ExplorerStore } from '../../explorer/state/explorer.store';
import { FakeThreatModelApi } from '../testing/fixtures';
import { ThreatModelIndex } from '../state/threat-model-index';
import { PROJECTS } from '../testing/setup';
import { WorkspacePageComponent } from './workspace-page';

// jsdom cannot run the real iX elements (no IntersectionObserver), so the page renders them inert.
beforeAll(() => {
  class NoIntersectionObserver {
    observe(): void { /* jsdom has no layout */ }
    unobserve(): void { /* nothing observed */ }
    disconnect(): void { /* nothing observed */ }
    takeRecords(): [] { return []; }
  }
  (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver ??= NoIntersectionObserver;
});

describe('WorkspacePageComponent', () => {
  let api: FakeThreatModelApi;
  let params: BehaviorSubject<ParamMap>;
  let navigate: ReturnType<typeof vi.fn>;

  async function render(p: Record<string, string>) {
    api = new FakeThreatModelApi();
    params = new BehaviorSubject(convertToParamMap(p));
    TestBed.overrideComponent(WorkspacePageComponent, {
      remove: { imports: [IxModule] }, add: { schemas: [CUSTOM_ELEMENTS_SCHEMA] },
    });
    TestBed.configureTestingModule({
      imports: [WorkspacePageComponent],
      providers: [
        provideRouter([]),
        { provide: ThreatModelApi, useValue: api },
        { provide: ThreatModelIndex, useValue: { set: () => undefined } },
        { provide: ExplorerStore, useValue: { projects: signal(PROJECTS) } },
        { provide: ActivatedRoute, useValue: { paramMap: params, queryParamMap: new BehaviorSubject(convertToParamMap({})) } },
      ],
    });
    navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true) as never;
    return api;
  }

  async function create() {
    const f = TestBed.createComponent(WorkspacePageComponent);
    f.detectChanges();
    for (let i = 0; i < 3; i++) { await f.whenStable(); f.detectChanges(); }
    return f;
  }

  it('opens the first project when none is in the URL', async () => {
    await render({});
    await create();
    expect(navigate).toHaveBeenCalledWith(['/threat-modeling', 'p1', 'overview'], { replaceUrl: true });
  });

  it('shows the project and tab named in the URL', async () => {
    await render({ projectId: 'p1', tab: 'zones' });
    const f = await create();
    const root: HTMLElement = f.nativeElement;
    const tabs = root.querySelector('ix-tabs') as HTMLElement & { activeTabKey?: string };
    expect(tabs.activeTabKey).toBe('zones');
    expect(root.querySelector('tm-zones-tab')).not.toBeNull();
  });

  it('offers to create a threat model and creates none by itself', async () => {
    await render({ projectId: 'p1' });
    api.model = null;
    const f = await create();
    const root: HTMLElement = f.nativeElement;
    expect(root.querySelector('ix-empty-state')?.getAttribute('header')).toBe('This project has no threat model yet');
    expect(api.writes('create')).toEqual([]);
    [...root.querySelectorAll('ix-button')].find(b => b.textContent?.includes('Create threat model'))!
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    for (let i = 0; i < 3; i++) { await f.whenStable(); f.detectChanges(); }
    expect(api.writes('create')).toHaveLength(1);
    expect(root.querySelector('ix-tabs')).not.toBeNull();
  });

  it('opens the tab the user picks', async () => {
    await render({ projectId: 'p1', tab: 'overview' });
    const f = await create();
    (f.nativeElement as HTMLElement).querySelector('ix-tabs')!
      .dispatchEvent(new CustomEvent('tabChange', { detail: 'diagram' }));
    expect(navigate).toHaveBeenCalledWith(['/threat-modeling', 'p1', 'diagram'], { queryParams: {} });
  });
});
