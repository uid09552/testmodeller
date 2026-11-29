import { CUSTOM_ELEMENTS_SCHEMA } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { IxModule } from '@siemens/ix-angular';
import { ModelEditorStore } from '../../state/model-editor.store';
import { SimulationPanelComponent } from '../simulation-panel/simulation-panel';
import { BottomPanelComponent } from './bottom-panel';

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

describe('BottomPanelComponent', () => {
  let fixture: ReturnType<typeof TestBed.createComponent<BottomPanelComponent>>;
  let store: ModelEditorStore;
  let root: HTMLElement;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [BottomPanelComponent],
      providers: [ModelEditorStore],
    }).compileComponents();
    // The iX wrappers start real web components; here they are inert elements.
    TestBed.overrideComponent(BottomPanelComponent, {
      remove: { imports: [IxModule, SimulationPanelComponent] },
      add: { schemas: [CUSTOM_ELEMENTS_SCHEMA] },
    });
    fixture = TestBed.createComponent(BottomPanelComponent);
    store = TestBed.inject(ModelEditorStore);
    fixture.detectChanges();
    root = fixture.nativeElement;
  });

  const tabChange = (key: string) => {
    root.querySelector('ix-tabs')!.dispatchEvent(new CustomEvent('tabChange', { detail: key }));
    fixture.detectChanges();
  };

  it('has four tabs in an ix-tabs strip and no hand-built tab buttons', () => {
    const keys = [...root.querySelectorAll('ix-tab-item')].map(t => t.getAttribute('tabkey'));
    expect(keys).toEqual(['scenario', 'testcases', 'validation', 'simulate']);
    expect(root.querySelector('[role="tab"]')).toBeNull();
  });

  it('switches the store tab when ix-tabs reports a change', () => {
    tabChange('testcases');
    expect(store.bottomTab()).toBe('testcases');
    expect(root.querySelector('[aria-label="Test cases"]')).toBeTruthy();
  });

  it('says why the test case list is empty and what to do', () => {
    tabChange('testcases');
    const empty = root.querySelector('ix-empty-state') as unknown as { header: string; description: string };
    expect(empty.header).toBe('No test cases yet');
    expect(empty.description).toContain('Add test case');
  });

  it('names the severity of each issue in text and puts the error count in the tab label', () => {
    tabChange('validation');
    const pill = root.querySelector('.bp-issue ix-pill') as HTMLElement;
    expect(pill.textContent?.trim()).toBe('Error');
    expect(root.querySelector('.bp-issue ix-icon-button')).toBeNull();
    expect(fixture.componentInstance.validationLabel()).toBe('Validation (1 error)');
  });

  it('says in words that the model is valid when it has no issues', () => {
    spyOnIssues([]);
    tabChange('validation');
    expect(root.textContent).toContain('Model is valid');
  });

  function spyOnIssues(issues: never[]): void {
    (store as unknown as { issues: () => never[] }).issues = () => issues;
  }
});
