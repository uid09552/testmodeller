import { Component, input } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { settle } from '../../../../core/ui/testing';
import { ModelEditorStore } from '../../state/model-editor.store';
import { SimulationPanelComponent } from '../simulation-panel/simulation-panel';
import { BottomPanelComponent } from './bottom-panel';

@Component({ selector: 'tm-simulation-panel', template: '' })
class SimulationPanelStub {
  readonly modelId = input<string | null>(null);
  readonly featureId = input<string | null>(null);
}

describe('BottomPanelComponent', () => {
  let fixture: ReturnType<typeof TestBed.createComponent<BottomPanelComponent>>;
  let store: ModelEditorStore;
  let root: HTMLElement;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [BottomPanelComponent],
      providers: [ModelEditorStore],
    })
      .overrideComponent(BottomPanelComponent, {
        remove: { imports: [SimulationPanelComponent] },
        add: { imports: [SimulationPanelStub] },
      })
      .compileComponents();
    fixture = TestBed.createComponent(BottomPanelComponent);
    store = TestBed.inject(ModelEditorStore);
    fixture.detectChanges();
    root = fixture.nativeElement;
  });

  const tabLinks = () => [...root.querySelectorAll<HTMLElement>('a[mat-tab-link]')];

  const openTab = async (label: string) => {
    tabLinks().find(t => (t.textContent ?? '').includes(label))!.click();
    await settle(fixture, 1);
  };

  it('has four tabs in a Material tab bar and no hand-built tab buttons', () => {
    expect(root.querySelector('nav[mat-tab-nav-bar]')).toBeTruthy();
    expect(tabLinks().length).toBe(4);
  });

  it('switches the store tab when a tab is chosen', async () => {
    await openTab('Test cases');
    expect(store.bottomTab()).toBe('testcases');
    expect(root.querySelector('[aria-label="Test cases"]')).toBeTruthy();
  });

  it('says why the test case list is empty and what to do', async () => {
    await openTab('Test cases');
    const empty = root.querySelector('tm-empty-state')!;
    expect(empty.textContent).toContain('No test cases yet');
    expect(empty.textContent).toContain('Add test case');
  });

  it('names the severity of each issue in text and puts the error count in the tab label', async () => {
    await openTab('Validation');
    const pill = root.querySelector('.bp-issue tm-pill') as HTMLElement;
    expect(pill.textContent).toContain('Error');
    expect(root.querySelector('.bp-issue button[matIconButton]')).toBeNull();
    expect(fixture.componentInstance.validationLabel()).toBe('Validation (1 error)');
  });

  it('says in words that the model is valid when it has no issues', async () => {
    (store as unknown as { issues: () => never[] }).issues = () => [];
    await openTab('Validation');
    expect(root.textContent).toContain('Model is valid');
  });
});
