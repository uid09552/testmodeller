import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, ParamMap, provideRouter, Router } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { ThreatModelApi } from '../../../core/api/threat-model-api';
import { ExplorerStore } from '../../explorer/state/explorer.store';
import { FakeThreatModelApi } from '../testing/fixtures';
import { ThreatModelIndex } from '../state/threat-model-index';
import { byText, PROJECTS } from '../testing/setup';
import { WorkspacePageComponent } from './workspace-page';

describe('WorkspacePageComponent', () => {
  let api: FakeThreatModelApi;
  let params: BehaviorSubject<ParamMap>;
  let navigate: ReturnType<typeof vi.fn>;

  async function render(p: Record<string, string>) {
    api = new FakeThreatModelApi();
    params = new BehaviorSubject(convertToParamMap(p));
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

  it('redirects the old description and walkthrough addresses to the page that holds them', async () => {
    await render({ projectId: 'p1', tab: 'stride-walkthrough' });
    await create();
    expect(navigate).toHaveBeenCalledWith(['/threat-modeling', 'p1', 'stride'], { replaceUrl: true, queryParams: { view: 'walkthrough' } });
    navigate.mockClear();
    TestBed.resetTestingModule();
    await render({ projectId: 'p1', tab: 'description' });
    await create();
    expect(navigate).toHaveBeenCalledWith(['/threat-modeling', 'p1', 'overview'], { replaceUrl: true, queryParams: {} });
  });

  it('shows the project and tab named in the URL', async () => {
    localStorage.setItem('tm-tra-quick-links', '0');
    await render({ projectId: 'p1', tab: 'zones' });
    const f = await create();
    const root: HTMLElement = f.nativeElement;
    expect(root.querySelector('nav[aria-label="Threat model"] a[aria-current="page"]')?.textContent).toContain('Zones');
    expect(root.querySelector('tm-zones-tab')).not.toBeNull();
  });

  it('offers to create a threat model and creates none by itself', async () => {
    await render({ projectId: 'p1' });
    api.model = null;
    const f = await create();
    const root: HTMLElement = f.nativeElement;
    expect(root.querySelector('tm-empty-state')?.textContent).toContain('This project has no threat model yet');
    expect(api.writes('create')).toEqual([]);
    byText(root, 'button', 'Create threat model').click();
    for (let i = 0; i < 3; i++) { await f.whenStable(); f.detectChanges(); }
    expect(api.writes('create')).toHaveLength(1);
    expect(root.querySelector('nav[aria-label="Threat model"]')).not.toBeNull();
  });

  it('groups the tabs by phase, and every tab keeps a direct link into the project', async () => {
    await render({ projectId: 'p1', tab: 'overview' });
    const f = await create();
    const root = f.nativeElement as HTMLElement;
    const links = [...root.querySelectorAll('nav[aria-label="Threat model"] mat-nav-list a')];
    expect(links.map(a => a.querySelector('[matListItemTitle], .mdc-list-item__primary-text')?.textContent?.trim()))
      .toContain('Security tests');
    expect(links.find(a => a.textContent?.includes('Diagram'))!.getAttribute('href')).toBe('/threat-modeling/p1/diagram');
    expect([...root.querySelectorAll('ol[aria-label="Phases"] .pn__step-title')].map(l => l.textContent?.trim()))
      .toEqual(['Describe', 'Assess', 'Mitigate', 'Report']);
  });

  it('has the AI button in the page header, not floating over the page, and it opens the assistant', async () => {
    await render({ projectId: 'p1', tab: 'overview' });
    const f = await create();
    const root = f.nativeElement as HTMLElement;
    expect(root.querySelector('.ai-launcher')).toBeNull();
    expect(root.querySelector('.ai-window')).toBeNull();
    const button = root.querySelector<HTMLButtonElement>('tm-page-header button[aria-label="AI assistant"]')!;
    button.click();
    for (let i = 0; i < 2; i++) { await f.whenStable(); f.detectChanges(); }
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(root.querySelector('.ai-window')).not.toBeNull();
  });
});
