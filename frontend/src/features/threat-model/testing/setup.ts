import { signal, Type } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ThreatModelApi } from '../../../core/api/threat-model-api';
import { ExplorerStore } from '../../explorer/state/explorer.store';
import { OrgApi } from '../../../core/api/org-api';
import { MatDialog } from '@angular/material/dialog';
import { By } from '@angular/platform-browser';
import { ConfirmService } from '../../../core/ui/confirm';
import { ThreatGridComponent } from '../components/threat-grid/threat-grid';
import { ToastService } from '../../../core/ui/toast';
import { AiTranscript } from '../state/ai-transcript';
import { ThreatModelIndex } from '../state/threat-model-index';
import { ThreatModelStore } from '../state/threat-model.store';
import { WorkspaceNav } from '../state/workspace-nav';
import { FakeThreatModelApi } from './fixtures';

export interface Harness<T> {
  fixture: ComponentFixture<T>;
  root: HTMLElement;
  api: FakeThreatModelApi;
  store: ThreatModelStore;
  nav: { go: ReturnType<typeof vi.fn> };
  /** Fakes for the feature test case side (ADR 0016). */
  org: { getTestCase: ReturnType<typeof vi.fn> };
  toasts: { show: ReturnType<typeof vi.fn> };
  /** Answers every destructive confirmation with `answer` (default: yes). */
  confirm: {
    danger: ReturnType<typeof vi.fn>; ask: ReturnType<typeof vi.fn>; answer: boolean;
    /** Answers the reason dialog with `reasonAnswer` (default: Cancel). */
    reason: ReturnType<typeof vi.fn>; reasonAnswer: string | null;
  };
  /** Fake `MatDialog`: `open` records its component and config; `closeWith(v)` fires `afterClosed`. */
  modals: { open: ReturnType<typeof vi.fn>; closeWith(v: unknown): void };
  settle(): Promise<void>;
}

/** Models of `PROJECTS`, as `ExplorerStore.modelPaths` lists them. */
export const MODEL_PATHS = [{
  projectId: 'p1', projectName: 'Shop', componentId: 'c1', componentName: 'Payments',
  featureId: 'f1', featureName: 'Pay',
  model: { id: 'm1', name: 'Checkout', status: 'draft' as const, states: 2, transitions: 1 },
}];

export const PROJECTS = [{
  id: 'p1', name: 'Shop', expanded: true,
  components: [{
    id: 'c1', name: 'Payments', expanded: true,
    features: [{ id: 'f1', name: 'Pay', description: '', models: [], expanded: true }],
  }],
}];

/**
 * Mounts a tab with a real store over the fake API. `prepare` fills the
 * fake's data before the store loads.
 */
export async function mount<T>(
  type: Type<T>, prepare: (api: FakeThreatModelApi) => void = () => undefined, inputs: Record<string, unknown> = {},
): Promise<Harness<T>> {
  const api = new FakeThreatModelApi();
  prepare(api);
  const nav = { go: vi.fn(), projectId: 'p1' };
  const org = {
    getTestCase: vi.fn(async (id: string) => ({
      id, version: 1, featureId: 'f1', name: `Case ${id}`, steps: [], assignments: [],
    })),
  };
  const toasts = { show: vi.fn(() => undefined) };
  const confirm = {
    answer: true,
    danger: vi.fn(async () => confirm.answer),
    ask: vi.fn(async () => confirm.answer),
    /** What the reason dialog answers; `null` is Cancel. */
    reasonAnswer: null as string | null,
    reason: vi.fn(async () => confirm.reasonAnswer),
  };
  let onClose: ((v: unknown) => void) | undefined;
  const modals = {
    open: vi.fn(() => ({ afterClosed: () => ({ subscribe: (cb: (v: unknown) => void) => { onClose = cb; } }) })),
    closeWith: (v: unknown) => onClose?.(v),
  };
  TestBed.configureTestingModule({
    imports: [type],
    providers: [
      provideRouter([]),
      ThreatModelStore,
      AiTranscript,
      { provide: WorkspaceNav, useValue: nav },
      { provide: ThreatModelApi, useValue: api },
      { provide: ThreatModelIndex, useValue: { set: () => undefined } },
      { provide: ExplorerStore, useValue: { projects: signal(PROJECTS), modelPaths: signal(MODEL_PATHS) } },
      { provide: OrgApi, useValue: org },
      { provide: ToastService, useValue: toasts },
      { provide: ConfirmService, useValue: confirm },
      { provide: MatDialog, useValue: modals },
    ],
  });
  const store = TestBed.inject(ThreatModelStore);
  await store.load('p1');
  const fixture = TestBed.createComponent(type);
  for (const [k, v] of Object.entries(inputs)) fixture.componentRef.setInput(k, v);
  fixture.detectChanges();
  // Writes reload the threat model, which takes several promise turns.
  const settle = async () => {
    for (let i = 0; i < 3; i++) {
      await new Promise(r => setTimeout(r));
      await fixture.whenStable();
      fixture.detectChanges();
    }
  };
  await settle();
  return { fixture, root: fixture.nativeElement, api, store, nav, org, toasts, confirm, modals, settle };
}

/** Re-exported so specs of this feature import their helpers from one place; see `core/ui/testing`. */
export { byText, fieldByLabel, inputByLabel, typeInto, pickOption, optionsOf, openDialog, snackText } from '../../../core/ui/testing';

/**
 * Opens a threat's editor the way a double-click on its row in the threat grid does. The grid
 * renders outside Angular, so specs of the editor use its output instead of the row.
 */
export async function openThreat(h: Harness<unknown>, id: string): Promise<void> {
  const grid = h.fixture.debugElement.query(By.directive(ThreatGridComponent)).componentInstance as ThreatGridComponent;
  grid.open.emit(h.store.threats().find(t => t.id === id)!);
  await h.settle();
}
