import { TestBed } from '@angular/core/testing';
import { StateDotComponent } from './state-dot';

describe('StateDotComponent', () => {
  function render(state: 'done' | 'started' | 'open') {
    TestBed.configureTestingModule({ imports: [StateDotComponent] });
    const f = TestBed.createComponent(StateDotComponent);
    f.componentRef.setInput('state', state);
    f.detectChanges();
    return f.nativeElement as HTMLElement;
  }

  it.each([
    ['done', 'dot--done', 'done'],
    ['started', 'dot--started', 'in progress'],
    ['open', 'dot--open', 'not started'],
  ] as const)('is a circle for %s whose class names the state, and says it in words', (state, cls, words) => {
    const el = render(state);
    expect(el.className).toContain(cls);
    expect(el.textContent).toContain(words);
  });
});
