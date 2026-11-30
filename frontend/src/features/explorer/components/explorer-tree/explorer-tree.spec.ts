import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { settle as settleFixture } from '../../../../core/ui/testing';
import { DrApi } from '../../../../core/api/dr-api';
import { ThreatModelApi } from '../../../../core/api/threat-model-api';
import { ConfirmService } from '../../../../core/ui/confirm';
import { ThreatModelIndex } from '../../../threat-model/state/threat-model-index';
import { ExplorerStore } from '../../state/explorer.store';
import { ExplorerTreeComponent } from './explorer-tree';

const PROJECTS = [
  { id: 'p1', name: 'Shop', expanded: true, components: [{ id: 'c1', name: 'Payments', expanded: true, features: [] }] },
  { id: 'p2', name: 'Blog', expanded: true, components: [] },
];

describe('ExplorerTreeComponent: threat models', () => {
  let byProject: ReturnType<typeof signal<Record<string, { id: string; name: string } | null>>>;
  let index: { byProject: typeof byProject; of: (id: string) => { id: string; name: string } | null; create: ReturnType<typeof vi.fn>; remove: ReturnType<typeof vi.fn>; set: ReturnType<typeof vi.fn> };
  const confirmSpy = { answer: true, danger: vi.fn(async () => confirmSpy.answer) };
  let router: Router;
  let root: HTMLElement;
  let fixture: ReturnType<typeof TestBed.createComponent<ExplorerTreeComponent>>;

  const settle = () => settleFixture(fixture);

  beforeEach(async () => {
    byProject = signal({ p1: { id: 'tm1', name: 'Shop threat model' }, p2: null });
    index = {
      byProject,
      of: id => byProject()[id] ?? null,
      create: vi.fn(async (projectId: string, name: string) => {
        byProject.update(m => ({ ...m, [projectId]: { id: 'tm2', name } }));
        return { id: 'tm2', name };
      }),
      remove: vi.fn(async (projectId: string) => byProject.update(m => ({ ...m, [projectId]: null }))),
      set: vi.fn(),
    };
    await TestBed.configureTestingModule({
      imports: [ExplorerTreeComponent],
      providers: [
        provideRouter([]),
        { provide: ThreatModelApi, useValue: {} },
        { provide: DrApi, useValue: { cockpit: vi.fn(async () => ({ services: [{ serviceId: 'p1', score: 40 }, { serviceId: 'p2', score: 100 }] })) } },
        { provide: ConfirmService, useValue: confirmSpy },
        { provide: ThreatModelIndex, useValue: index },
        {
          provide: ExplorerStore,
          useValue: {
            projects: signal(PROJECTS), error: signal(null), newItemPrompt: signal(null),
            isSelected: () => false, select: vi.fn(), toggleProject: vi.fn(), setAllExpanded: vi.fn(),
          },
        },
      ],
    }).compileComponents();
    router = TestBed.inject(Router);
    vi.spyOn(router, 'navigate').mockResolvedValue(true);
    fixture = TestBed.createComponent(ExplorerTreeComponent);
    fixture.detectChanges();
    root = fixture.nativeElement;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
    document.querySelectorAll('.cdk-overlay-container').forEach(c => c.replaceChildren());
  });

  const items = () => [...root.querySelectorAll<HTMLElement>('.tree-item')];
  const threat = (name: string) => root.querySelector<HTMLElement>(`.tree-item--threat[aria-label="Threat model ${name}"]`);
  // The context menu is a mat-menu: its panel lives in the overlay, in document.body.
  const menuButtons = () => [...document.querySelectorAll<HTMLButtonElement>('.mat-mdc-menu-panel [role="menuitem"]')];
  const menuItems = () => menuButtons().map(b => b.querySelector('.ctx-label')?.textContent?.trim());
  const contextMenu = async (el: HTMLElement) => {
    el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 50, clientY: 50 }));
    await settle();
  };

  it('lists the threat model right under its project, with a shield icon', () => {
    const rows = items().map(r => r.getAttribute('aria-label'));
    expect(rows).toEqual([
      'Project Shop', 'Threat model Shop threat model', 'Disaster recovery of Shop',
      'Component Payments', 'Project Blog', 'Disaster recovery of Blog',
    ]);
    expect(threat('Shop threat model')!.querySelector('mat-icon.tree-item__icon--threat')).not.toBeNull();
  });

  it('has one Disaster recovery row under every project, which opens the guide and lists no pages', () => {
    expect(root.querySelectorAll('.tree-item--dr')).toHaveLength(2);
    root.querySelector<HTMLElement>('.tree-item--dr[aria-label="Disaster recovery of Shop"]')!.click();
    expect(router.navigate).toHaveBeenCalledWith(['/disaster-recovery', 'p1', 'guide']);
    fixture.detectChanges();
    // the pages are the header menu of the disaster recovery view, not tree items
    expect(root.querySelectorAll('.tree-item--dr-page')).toHaveLength(0);
    expect(root.querySelector('[aria-label="Business impact of Shop"]')).toBeNull();
  });

  it('shows no threat model item for a project without one', () => {
    expect(root.querySelectorAll('.tree-item--threat')).toHaveLength(1);
  });

  it('opens the threat model workspace on click', () => {
    threat('Shop threat model')!.click();
    expect(router.navigate).toHaveBeenCalledWith(['/threat-modeling', 'p1', 'overview']);
  });

  it('offers "New threat model" on a project without one, and creates and opens it', async () => {
    const blog = items().find(r => r.getAttribute('aria-label') === 'Project Blog')!;
    await contextMenu(blog);
    expect(menuItems()).toContain('New threat model');
    expect(menuItems()).not.toContain('Open threat model');
    menuButtons().find(b => b.textContent?.includes('New threat model'))!.click();
    await settle();
    expect(index.create).toHaveBeenCalledWith('p2', 'Blog threat model');
    expect(router.navigate).toHaveBeenCalledWith(['/threat-modeling', 'p2', 'overview']);
    expect(threat('Blog threat model')).not.toBeNull();
  });

  it('offers "Open threat model" instead on a project that has one', async () => {
    await contextMenu(items().find(r => r.getAttribute('aria-label') === 'Project Shop')!);
    expect(menuItems()).toContain('Open threat model');
    expect(menuItems()).not.toContain('New threat model');
  });

  it('deletes a threat model from its own menu, after confirming', async () => {
    confirmSpy.answer = false;
    const open = () => contextMenu(threat('Shop threat model')!);
    await open();
    expect(menuItems()).toEqual(['Open threat model', 'Delete threat model']);
    const del = () => menuButtons().find(b => b.textContent?.includes('Delete'))!.click();
    del();
    await settle();
    expect(index.remove).not.toHaveBeenCalled();
    confirmSpy.answer = true;
    await open();
    del();
    await settle();
    expect(index.remove).toHaveBeenCalledWith('p1');
    expect(threat('Shop threat model')).toBeNull();
  });

  it('filters the tree by name, keeping the path to each match, and the count follows', async () => {
    const input = root.querySelector<HTMLInputElement>('input[type="search"]')!;
    input.value = 'pay';
    input.dispatchEvent(new Event('input'));
    await settle();
    expect(items().map(r => r.getAttribute('aria-label'))).toEqual(['Project Shop', 'Component Payments']);
    expect(root.querySelector('.tree-foot')?.textContent).toMatch(/1 of 2\s+projects/);
    input.value = 'nothing like this';
    input.dispatchEvent(new Event('input'));
    await settle();
    expect(items()).toHaveLength(0);
    expect(root.querySelector('.tree-empty')?.textContent).toContain('matches');
  });

  it('clears the search with the clear button and shows the whole tree again', async () => {
    const input = root.querySelector<HTMLInputElement>('input[type="search"]')!;
    input.value = 'blog';
    input.dispatchEvent(new Event('input'));
    await settle();
    expect(items().map(r => r.getAttribute('aria-label'))).toEqual(['Project Blog', 'Disaster recovery of Blog']);
    root.querySelector<HTMLButtonElement>('button[aria-label="Clear search"]')!.click();
    await settle();
    expect(items()).toHaveLength(6);
  });

  it('opens the same menu from the "more actions" button of a row, without selecting the row', async () => {
    const shop = items().find(r => r.getAttribute('aria-label') === 'Project Shop')!;
    shop.querySelector<HTMLButtonElement>('button[aria-label="More actions for project"]')!.click();
    await settle();
    expect(menuItems()).toContain('Add component');
    expect(menuItems()).toContain('Rename');
  });

  it('shows the disaster recovery readiness as a status dot on the DR row, with its number as the label', async () => {
    await settle();
    const dot = (project: string) => root.querySelector(`.tree-item--dr[aria-label="Disaster recovery of ${project}"] .tree-item__dot`);
    expect(dot('Shop')?.getAttribute('aria-label')).toBe('Readiness 40 %');
    expect(dot('Shop')?.className).toContain('tree-item__dot--review');
    expect(dot('Blog')?.className).toContain('tree-item__dot--approved');
  });

  it('has a Projects header with add and a menu to expand or collapse everything', async () => {
    expect(root.querySelector('.tree-head__title')?.textContent?.trim()).toBe('Projects');
    root.querySelector<HTMLButtonElement>('button[aria-label="More project actions"]')!.click();
    await settle();
    const item = (t: string) => [...document.querySelectorAll<HTMLButtonElement>('.mat-mdc-menu-panel [role="menuitem"]')]
      .find(b => b.textContent?.includes(t))!;
    item('Collapse all').click();
    await settle();
    const store = TestBed.inject(ExplorerStore) as unknown as { setAllExpanded: ReturnType<typeof vi.fn> };
    expect(store.setAllExpanded).toHaveBeenCalledWith(false);
  });
});
