import { CUSTOM_ELEMENTS_SCHEMA } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { IxModule } from '@siemens/ix-angular';
import { ModelEditorStore } from '../../state/model-editor.store';
import { TestCasesPanelComponent } from './test-cases-panel';

// Importing iX registers its custom elements, which observe visibility, an API jsdom lacks.
beforeAll(() => {
  class NoIntersectionObserver {
    observe(): void { /* jsdom has no layout */ }
    unobserve(): void { /* nothing observed */ }
    disconnect(): void { /* nothing observed */ }
    takeRecords(): [] { return []; }
  }
  (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver ??= NoIntersectionObserver;
});

async function setup() {
  await TestBed.configureTestingModule({
    imports: [TestCasesPanelComponent],
    providers: [ModelEditorStore],
  }).compileComponents();
  // The iX wrappers start real web components; here they are inert elements.
  TestBed.overrideComponent(TestCasesPanelComponent, {
    remove: { imports: [IxModule] },
    add: { schemas: [CUSTOM_ELEMENTS_SCHEMA] },
  });
  return { fixture: TestBed.createComponent(TestCasesPanelComponent), store: TestBed.inject(ModelEditorStore) };
}

describe('TestCasesPanelComponent stale tests', () => {
  it('shows the model count, and a text marker with the reasons on each stale test', async () => {
    const { fixture, store } = await setup();
    const a = store.addNode('initial', 0, 0);
    const stale = store.addTest(a.id, 'Path 1')!;
    store.addTest(a.id, 'Path 2');
    store.select(a.id, 'node');
    store.setStaleTests([{
      testCaseId: stale.id,
      reasons: [{ code: 'STEP_UNASSIGNED', stepOrder: 2, message: 'step 2 lost its transition' }],
    }]);
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;

    expect(root.querySelector('.tests__head .tests__stale')?.textContent?.trim()).toBe('1 stale');
    const rows = [...root.querySelectorAll('.tc-row')];
    expect(rows).toHaveLength(2);
    expect(rows[0].querySelector('ix-pill[variant="warning"]')?.textContent?.trim()).toBe('Stale');
    expect(rows[0].querySelector('.stale-reason')?.textContent).toBe('step 2 lost its transition');
    expect(rows[1].querySelector('ix-pill[variant="warning"]')).toBeNull();

    (root.querySelector('.tests__head .tests__stale') as HTMLElement).click();
    expect(store.bottomTab()).toBe('validation');
  });
});

describe('TestCasesPanelComponent results', () => {
  it('labels the latest result with text and an icon, not colour alone', async () => {
    const { fixture, store } = await setup();
    const a = store.addNode('initial', 0, 0);
    const t = store.addTest(a.id, 'Path 1')!;
    store.addTest(a.id, 'Path 2');
    store.updateTest(a.id, t.id, {
      lastResult: { status: 'failed', executedAt: '2026-10-01T09:00:00Z', message: 'boom' },
    });
    store.select(a.id, 'node');
    fixture.detectChanges();
    const rows = [...(fixture.nativeElement as HTMLElement).querySelectorAll('.tc-row')];

    const pill = [...rows[0].querySelectorAll('ix-pill')].find(p => p.textContent?.trim() === 'Failed')!;
    expect(pill).toBeTruthy();
    expect((pill as unknown as { icon: string }).icon).toBeTruthy();
    expect((pill as unknown as { title: string }).title).toContain('boom');
    expect([...rows[1].querySelectorAll('ix-pill')].some(p => p.textContent?.trim() === 'Failed')).toBe(false);
  });

  it('gives every icon-only button a name', async () => {
    const { fixture, store } = await setup();
    const a = store.addNode('initial', 0, 0);
    store.addTest(a.id, 'Path 1');
    store.select(a.id, 'node');
    fixture.detectChanges();
    const buttons = [...(fixture.nativeElement as HTMLElement).querySelectorAll('ix-icon-button')];
    expect(buttons.length).toBeGreaterThan(0);
    for (const b of buttons) expect(b.getAttribute('aria-label')).toBeTruthy();
  });
});
