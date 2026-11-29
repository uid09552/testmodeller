import { CUSTOM_ELEMENTS_SCHEMA } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { IxModule, ToastService } from '@siemens/ix-angular';
import { ApiError } from '../../../core/api/api-error';
import { DrApi } from '../../../core/api/dr-api';
import { DrAssistantComponent } from './dr-assistant';

// Importing iX registers custom elements that observe visibility, which jsdom lacks.
beforeAll(() => {
  class NoIntersectionObserver {
    observe(): void { /* jsdom has no layout */ }
    unobserve(): void { /* nothing observed */ }
    disconnect(): void { /* nothing observed */ }
    takeRecords(): [] { return []; }
  }
  (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver ??= NoIntersectionObserver;
});

describe('DrAssistantComponent', () => {
  const answer = {
    model: 'm', promptVersion: 'dr-v1',
    proposals: [
      { kind: 'disruptions', data: { name: 'Ransomware', category: 'cyber_attack', likelihood: 3, impact: 4 }, rationale: 'likely' },
      { kind: 'disruptions', data: { name: 'Power outage', category: 'power_outage' } },
    ],
  };

  function render(stage: string, api: Partial<Record<keyof DrApi, unknown>>) {
    TestBed.configureTestingModule({
      imports: [DrAssistantComponent],
      providers: [provideRouter([]), { provide: DrApi, useValue: api }, { provide: ToastService, useValue: { show: vi.fn() } }],
    });
    TestBed.overrideComponent(DrAssistantComponent, { remove: { imports: [IxModule] }, add: { schemas: [CUSTOM_ELEMENTS_SCHEMA] } });
    const f = TestBed.createComponent(DrAssistantComponent);
    f.componentRef.setInput('stage', stage);
    f.componentRef.setInput('serviceId', 'p1');
    f.detectChanges();
    return { f, c: f.componentInstance, root: f.nativeElement as HTMLElement };
  }

  it('offers nothing in a stage that has no proposals', () => {
    const { root } = render('plan', {});
    expect(root.querySelector('.ai')).toBeNull();
  });

  it('proposes objectives for the IT service and applies them to the profile, keeping the owner', async () => {
    const api = {
      assistant: vi.fn().mockResolvedValue({ model: 'm', promptVersion: 'dr-v2', proposals: [
        { kind: 'profile', data: { owner: '', criticality: 'tier1', mtpdMinutes: 240, rtoMinutes: 120, rpoMinutes: 15 }, rationale: 'first high rating at 4 h' },
      ] }),
      getService: vi.fn().mockResolvedValue({ id: 'p1', version: 3, owner: 'Platform team', criticality: 'tier3', rtoMinutes: null }),
      updateService: vi.fn().mockResolvedValue({}),
      createItem: vi.fn(),
    };
    const { c } = render('service', api);
    await c.ask();
    expect(api.assistant).toHaveBeenCalledWith('p1', { stage: 'service', kind: 'profile', prompt: undefined });
    expect(c.cards()[0].title).toBe('Objectives of the IT service');
    await c.accept(c.cards()[0]);
    expect(api.updateService).toHaveBeenCalledWith('p1', 3, {
      owner: 'Platform team', criticality: 'tier1', mtpdMinutes: 240, rtoMinutes: 120, rpoMinutes: 15,
    });
    expect(api.createItem).not.toHaveBeenCalled();
  });

  it('asks for the stage and shows the proposals as cards, without storing anything', async () => {
    const api = { assistant: vi.fn().mockResolvedValue(answer), createItem: vi.fn() };
    const { c, f, root } = render('disruptions', api);
    const pending = vi.fn();
    c.pending.subscribe(pending);
    c.open.set(true);
    c.setPrompt(new CustomEvent('valueChange', { detail: ' focus on the database ' }));
    await c.ask();
    f.detectChanges();
    expect(api.assistant).toHaveBeenCalledWith('p1', { stage: 'disruptions', kind: 'disruptions', prompt: 'focus on the database' });
    expect(root.querySelectorAll('.ai__card')).toHaveLength(2);
    expect(root.querySelector('.ai__card')!.textContent).toContain('Proposal');
    expect(api.createItem).not.toHaveBeenCalled();
    expect(pending).toHaveBeenLastCalledWith(true);
  });

  it('creates the item through the normal route when a proposal is accepted, and drops a rejected one', async () => {
    const api = { assistant: vi.fn().mockResolvedValue(answer), createItem: vi.fn().mockResolvedValue({}) };
    const { c } = render('disruptions', api);
    const accepted = vi.fn();
    c.accepted.subscribe(accepted);
    await c.ask();
    const [first, second] = c.cards();
    await c.accept(first);
    expect(api.createItem).toHaveBeenCalledWith('p1', 'disruptions', first.draft.data);
    expect(accepted).toHaveBeenCalledTimes(1);
    c.reject(second);
    expect(c.cards()).toHaveLength(0);
  });

  it('keeps a proposal and shows the reason when the server refuses it', async () => {
    const api = { assistant: vi.fn().mockResolvedValue(answer), createItem: vi.fn().mockRejectedValue(new Error('rtoMinutes: too high')) };
    const { c } = render('disruptions', api);
    await c.ask();
    await c.accept(c.cards()[0]);
    expect(c.cards()).toHaveLength(2);
    expect(c.cards()[0].error).toBe('rtoMinutes: too high');
    expect(c.cards()[0].busy).toBe(false);
  });

  it('points at the settings when no provider is configured', async () => {
    const api = { assistant: vi.fn().mockRejectedValue(new ApiError('no AI provider configured; see Settings', 503)) };
    const { c } = render('bia', api);
    await c.ask();
    expect(c.error()).toContain('no AI provider');
    expect(c.noProvider()).toBe(true);
  });

  it('lets the people stage choose between roles and communication rules', () => {
    const { c } = render('people', {});
    expect(c.kinds()).toEqual(['roles', 'communication-rules']);
    c.pickKind(new CustomEvent('valueChange', { detail: 'communication-rules' }));
    expect(c.kind()).toBe('communication-rules');
    c.pickKind(new CustomEvent('valueChange', { detail: 'tests' }));
    expect(c.kind()).toBe('communication-rules');
  });

  it('says so when the assistant has no proposals, and makes only the first Accept primary', async () => {
    const api = { assistant: vi.fn().mockResolvedValue({ model: 'm', promptVersion: 'dr-v2', proposals: [] }) };
    const { c, f, root } = render('disruptions', api);
    c.open.set(true);
    await c.ask();
    f.detectChanges();
    expect(root.textContent).toContain('No proposals. Change the instruction and ask again.');

    api.assistant.mockResolvedValue(answer);
    await c.ask();
    f.detectChanges();
    const accepts = [...root.querySelectorAll('.ai__card ix-button')].filter(b => b.getAttribute('aria-label')?.startsWith('Accept'));
    expect(accepts.map(b => (b as unknown as { variant: string }).variant)).toEqual(['primary', 'secondary']);
    expect(root.querySelector('.ai__cards')!.getAttribute('aria-live')).toBe('polite');
  });
});
