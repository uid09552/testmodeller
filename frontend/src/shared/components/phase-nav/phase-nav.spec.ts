import { axeViolations } from '../../../testing/axe';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { nextStep, PhaseNavComponent, phaseState, toPhases, type PhaseDef } from './phase-nav';

const defs: PhaseDef[] = [
  { key: 'a', label: 'Alpha', items: [{ key: 'a1', label: 'One', icon: 'home' }, { key: 'a2', label: 'Two', icon: 'home' }] },
  { key: 'b', label: 'Beta', items: [{ key: 'b1', label: 'Three', icon: 'home' }] },
];
const link = (k: string) => ['/x', k];

describe('phase helpers', () => {
  it('a phase is done when all its pages are, open when none started, else started; pages without state are ignored', () => {
    const p = (s: Record<string, 'done' | 'started' | 'open'>) => toPhases(defs, link, s)[0];
    expect(phaseState(p({ a1: 'done', a2: 'done' }))).toBe('done');
    expect(phaseState(p({ a1: 'done', a2: 'open' }))).toBe('started');
    expect(phaseState(p({ a1: 'open', a2: 'open' }))).toBe('open');
    expect(phaseState(p({ a1: 'done' }))).toBe('done');
    expect(phaseState(p({}))).toBeNull();
  });

  it('the next step is the first page that is not done', () => {
    expect(nextStep(toPhases(defs, link, { a1: 'done', a2: 'started', b1: 'open' }))?.key).toBe('a2');
    expect(nextStep(toPhases(defs, link, { a1: 'done', a2: 'done', b1: 'done' }))).toBeNull();
  });
});

describe('PhaseNavComponent', () => {
  function render(current: string | null, open = true) {
    localStorage.clear();
    if (open) localStorage.setItem('tm-phase-nav', '0');
    TestBed.configureTestingModule({ imports: [PhaseNavComponent], providers: [provideRouter([])] });
    const f = TestBed.createComponent(PhaseNavComponent);
    f.componentRef.setInput('phases', toPhases(defs, link, { a1: 'done', a2: 'done', b1: 'open' }));
    f.componentRef.setInput('current', current);
    f.componentRef.setInput('label', 'Things');
    f.detectChanges();
    return f;
  }

  it('marks the current page and its phase, and shows the status of phases', () => {
    const el = render('b1').nativeElement as HTMLElement;
    expect(el.querySelector('a[aria-current="page"]')?.textContent).toContain('Three');
    expect(el.querySelector('a[aria-current="step"]')?.textContent).toContain('Beta');
    expect(el.querySelector('li:first-child .pn__dot--done')).not.toBeNull();
    expect(el.querySelectorAll('mat-nav-list a').length).toBe(3);
  });

  it('shows a warning with text on a page that needs attention, and "N steps" on every step', () => {
    localStorage.clear();
    TestBed.configureTestingModule({ imports: [PhaseNavComponent], providers: [provideRouter([])] });
    const f = TestBed.createComponent(PhaseNavComponent);
    f.componentRef.setInput('phases', toPhases(defs, link, { a1: 'done' }, { b1: true }));
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    const row = [...el.querySelectorAll('mat-nav-list a')].find(a => a.textContent?.includes('Three'))!;
    expect(row.textContent).toContain('warning');
    expect(row.textContent).toContain('needs attention');
    expect(el.querySelector('ol[aria-label="Phases"]')?.textContent).toContain('2 steps');
  });

  it('collapses the quick links, keeps the stepper, and says where you are', () => {
    const f = render('a2');
    const el = f.nativeElement as HTMLElement;
    const btn = el.querySelector('button')!;
    expect(btn.textContent).toContain('Collapse');
    expect(btn.getAttribute('aria-expanded')).toBe('true');
    btn.click();
    f.detectChanges();
    expect(btn.getAttribute('aria-expanded')).toBe('false');
    expect(el.querySelector('mat-nav-list')).toBeNull();
    expect(el.querySelector('ol[aria-label="Phases"]')).not.toBeNull();
    expect(el.textContent).toContain('Alpha › Two');
  });

  it('starts collapsed on a narrow window when the user has not chosen, and open on a wide one', () => {
    const narrow = (matches: boolean) => vi.stubGlobal('matchMedia', () => ({ matches }));
    narrow(true);
    expect((render('a1', false).nativeElement as HTMLElement).querySelector('mat-nav-list')).toBeNull();
    TestBed.resetTestingModule();
    narrow(false);
    expect((render('a1', false).nativeElement as HTMLElement).querySelector('mat-nav-list')).not.toBeNull();
    vi.unstubAllGlobals();
  });

  it('without a saved choice the cards are open on the first page of the view and closed on the others', () => {
    const cards = (f: ReturnType<typeof render>) => (f.nativeElement as HTMLElement).querySelector('mat-nav-list');
    expect(cards(render('a1', false))).not.toBeNull();
    TestBed.resetTestingModule();
    expect(cards(render('b1', false))).toBeNull();
  });

  it('has no axe violations', async () => {
    expect(await axeViolations(render('b1').nativeElement)).toEqual([]);
  });
});
