import { CUSTOM_ELEMENTS_SCHEMA, signal, Type } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ThreatModelApi } from '../../../core/api/threat-model-api';
import { ExplorerStore } from '../../explorer/state/explorer.store';
import { OrgApi } from '../../../core/api/org-api';
import { IxModule, MessageService, ModalService, ToastService } from '@siemens/ix-angular';
import { ConfirmService } from '../../../core/ui/confirm';
import { AiTranscript } from '../state/ai-transcript';
import { ThreatModelIndex } from '../state/threat-model-index';
import { ThreatModelStore } from '../state/threat-model.store';
import { WorkspaceNav } from '../state/workspace-nav';
import { AiBadgeComponent } from '../components/ai-badge/ai-badge';
import { ChatWindowComponent } from '../../../shared/components/chat-window/chat-window';
import { ProposalPillComponent } from '../../../shared/components/proposal-pill/proposal-pill';
import { AiChatComponent } from '../components/ai-chat/ai-chat';
import { AssetsTabComponent } from '../components/assets-tab/assets-tab';
import { BaselinesTabComponent } from '../components/baselines-tab/baselines-tab';
import { ComponentsTabComponent } from '../components/components-tab/components-tab';
import { ControlsTabComponent } from '../components/controls-tab/controls-tab';
import { ConvertTestComponent } from '../components/convert-test/convert-test';
import { CoveringTestsComponent } from '../components/covering-tests/covering-tests';
import { DiagramPropertiesComponent } from '../components/diagram-properties/diagram-properties';
import { EditorDrawerComponent } from '../components/editor-drawer/editor-drawer';
import { EntityTableComponent } from '../components/entity-table/entity-table';
import { FlowsTabComponent } from '../components/flows-tab/flows-tab';
import { MultiPickComponent } from '../components/multi-pick/multi-pick';
import { OverviewTabComponent } from '../components/overview-tab/overview-tab';
import { ReportTabComponent } from '../components/report-tab/report-tab';
import { RiskMatrixComponent } from '../components/risk-matrix/risk-matrix';
import { RisksTabComponent } from '../components/risks-tab/risks-tab';
import { SecurityTestsTabComponent } from '../components/security-tests-tab/security-tests-tab';
import { ThreatDiagramComponent } from '../components/threat-diagram/threat-diagram';
import { ThreatsTabComponent } from '../components/threats-tab/threats-tab';
import { ZonesTabComponent } from '../components/zones-tab/zones-tab';
import { FakeThreatModelApi } from './fixtures';

// jsdom cannot run the real iX elements (no IntersectionObserver), so the tabs render them inert.
beforeAll(() => {
  class NoIntersectionObserver {
    observe(): void { /* jsdom has no layout */ }
    unobserve(): void { /* nothing observed */ }
    disconnect(): void { /* nothing observed */ }
    takeRecords(): [] { return []; }
  }
  (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver ??= NoIntersectionObserver;
});

/** Every threat-model component that renders iX elements; mounted inert, with plain custom elements. */
const IX_COMPONENTS: Type<unknown>[] = [
  AiBadgeComponent, ChatWindowComponent, ProposalPillComponent, AiChatComponent, AssetsTabComponent, BaselinesTabComponent,
  ComponentsTabComponent, ControlsTabComponent, ConvertTestComponent, CoveringTestsComponent,
  DiagramPropertiesComponent, EditorDrawerComponent, EntityTableComponent, FlowsTabComponent,
  MultiPickComponent, OverviewTabComponent, ReportTabComponent, RiskMatrixComponent, RisksTabComponent,
  SecurityTestsTabComponent, ThreatDiagramComponent, ThreatsTabComponent, ZonesTabComponent,
];

/** Replaces the iX module of the threat-model components by inert custom elements. */
export function inertIx(): void {
  for (const c of IX_COMPONENTS) {
    TestBed.overrideComponent(c, { remove: { imports: [IxModule] }, add: { schemas: [CUSTOM_ELEMENTS_SCHEMA] } });
  }
}

export interface Harness<T> {
  fixture: ComponentFixture<T>;
  root: HTMLElement;
  api: FakeThreatModelApi;
  store: ThreatModelStore;
  nav: { go: ReturnType<typeof vi.fn> };
  /** Fakes for the feature test case side (ADR 0016). */
  org: { getTestCase: ReturnType<typeof vi.fn> };
  messages: { information: ReturnType<typeof vi.fn>; answer: string };
  toasts: { show: ReturnType<typeof vi.fn> };
  /** Answers every destructive confirmation with `answer` (default: yes). */
  confirm: { danger: ReturnType<typeof vi.fn>; ask: ReturnType<typeof vi.fn>; answer: boolean };
  /** Fake `ModalService`: `open` records its config; `closeWith(v)` fires `onClose`. */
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
  // A confirmation answers with `messages.answer` ("convert" unless a test changes it).
  const messages = {
    answer: 'convert',
    information: vi.fn(async () => ({
      once: (cb: (r: { payload: string }) => void) => cb({ payload: messages.answer }),
    })),
  };
  const toasts = { show: vi.fn(async () => undefined) };
  const confirm = {
    answer: true,
    danger: vi.fn(async () => confirm.answer),
    ask: vi.fn(async () => messages.answer === 'convert'),
  };
  let onClose: ((v: unknown) => void) | undefined;
  const modals = {
    open: vi.fn(async () => ({ onClose: { once: (cb: (v: unknown) => void) => { onClose = cb; } } })),
    closeWith: (v: unknown) => onClose?.(v),
  };
  inertIx();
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
      { provide: MessageService, useValue: messages },
      { provide: ToastService, useValue: toasts },
      { provide: ConfirmService, useValue: confirm },
      { provide: ModalService, useValue: modals },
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
  return { fixture, root: fixture.nativeElement, api, store, nav, org, messages, toasts, confirm, modals, settle };
}

/**
 * The element matching `selector` whose text contains `text`. A plain `button` also finds the iX
 * buttons (`ix-button`), which render as custom elements in these specs.
 */
export function byText<E extends HTMLElement = HTMLElement>(root: HTMLElement, selector: string, text: string): E {
  const sel = selector === 'button' ? 'button, ix-button' : selector;
  const el = [...root.querySelectorAll<E>(sel)].find(e => e.textContent?.trim().includes(text));
  if (!el) throw new Error(`no ${selector} with text "${text}"`);
  return el;
}

/**
 * Sets what the user typed or chose. For iX inputs, textareas, selects and checkboxes it fires
 * the event the real element fires (`valueChange` or `checkedChange`, value in `detail`).
 */
export function setValue(el: Element, value: string | boolean): void {
  if (/^IX-/.test(el.tagName)) {
    const name = typeof value === 'boolean' ? 'checkedChange' : 'valueChange';
    el.dispatchEvent(new CustomEvent(name, { detail: value }));
    return;
  }
  const field = el as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
  field.value = String(value);
  field.dispatchEvent(new Event(field instanceof HTMLSelectElement ? 'change' : 'input'));
}

const FIELDS = 'ix-input, ix-textarea, ix-select, ix-date-input, ix-number-input, ix-checkbox, ix-toggle-button';

/** The iX field with this label (its `label` property, or attribute when it is static). */
export function ixField(root: HTMLElement, label: string, partial = false): HTMLElement {
  const el = [...root.querySelectorAll<HTMLElement & { label?: string }>(FIELDS)]
    .find(e => {
      const l = e.label ?? e.getAttribute('label') ?? '';
      return partial ? l.includes(label) : l === label;
    });
  if (!el) throw new Error(`no iX field labelled "${label}"`);
  return el;
}

/** The value an iX select item list offers, as `[value, label]` pairs. */
export function itemsOf(select: HTMLElement): [string, string][] {
  return [...select.querySelectorAll<HTMLElement & { value?: string; label?: string }>('ix-select-item')]
    .map(i => [i.value ?? i.getAttribute('value') ?? '', i.label ?? i.getAttribute('label') ?? '']);
}
