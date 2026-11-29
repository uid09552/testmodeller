import { TestBed } from '@angular/core/testing';
import { ProposalPillComponent, ProposalState } from './proposal-pill';

describe('ProposalPillComponent', () => {
  function pill(state: ProposalState): HTMLElement {
    TestBed.configureTestingModule({ imports: [ProposalPillComponent] });
    const f = TestBed.createComponent(ProposalPillComponent);
    f.componentRef.setInput('state', state);
    f.detectChanges();
    return f.nativeElement.querySelector('tm-pill') as HTMLElement;
  }

  it('shows an undecided proposal as a proposal in the information family', () => {
    for (const s of ['pending', 'working'] as const) {
      TestBed.resetTestingModule();
      const el = pill(s);
      expect(el.textContent).toContain('Proposal');
      expect(el.classList).toContain('pill--information');
    }
  });

  it('says accepted or rejected in text, never by colour alone', () => {
    TestBed.resetTestingModule();
    expect(pill('accepted').textContent).toContain('Accepted');
    TestBed.resetTestingModule();
    const r = pill('rejected');
    expect(r.textContent).toContain('Rejected');
    expect(r.classList).toContain('pill--neutral');
  });
});
