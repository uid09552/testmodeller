import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatDialogRef } from '@angular/material/dialog';
import { SearchDialogComponent } from './search-dialog';
import { SearchItem } from './search-engine';
import { SearchIndex } from './search-index';

describe('SearchDialogComponent', () => {
  // jsdom does not implement scrollIntoView; the dialog calls it in a microtask after a key press.
  beforeAll(() => { Element.prototype.scrollIntoView ??= () => undefined; });

  const opened: string[] = [];
  const item = (id: string, kind: SearchItem['kind'], title: string, path?: string): SearchItem =>
    ({ id, kind, title, path, go: () => opened.push(id) });
  const items = [
    item('page:test-cases', 'page', 'Test cases'),
    item('model:1', 'model', 'Login Flow', 'Shop › Accounts › Login'),
    item('feature:1', 'feature', 'Login', 'Shop › Accounts'),
    item('testcase:1', 'testcase', 'Wrong password shows an error', 'Shop › Accounts › Login › Login Flow'),
    item('testcase:2', 'testcase', 'Valid credentials open the account', 'Shop › Accounts › Login › Login Flow'),
  ];
  const close = vi.fn();
  const remember = vi.fn();

  function render(state: 'ready' | 'loading' | 'error' = 'ready') {
    opened.length = 0;
    close.mockClear();
    remember.mockClear();
    TestBed.configureTestingModule({
      imports: [SearchDialogComponent],
      providers: [
        { provide: MatDialogRef, useValue: { close } },
        {
          provide: SearchIndex,
          useValue: {
            items: signal(items), recent: signal<string[]>([]), testCaseState: signal(state),
            searchTestCases: vi.fn(async () => undefined), remember,
          },
        },
      ],
    });
    const f = TestBed.createComponent(SearchDialogComponent);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    const type = (text: string) => {
      const input = el.querySelector('input')!;
      input.value = text;
      input.dispatchEvent(new Event('input'));
      f.detectChanges();
    };
    const key = (k: string) => {
      el.querySelector('input')!.dispatchEvent(new KeyboardEvent('keydown', { key: k, cancelable: true, bubbles: true }));
      f.detectChanges();
    };
    const titles = () => [...el.querySelectorAll('[role=option] .tm-body')].map(t => t.textContent?.trim());
    const chips = () => [...el.querySelectorAll('.sd__propose mat-chip')].map(c => c.textContent?.replace(/\s+/g, ' ').replace(/^\S*\s/, '').trim());
    return { f, el, type, key, titles, chips };
  }

  it('lists the pages before anything is typed, and proposes kinds', () => {
    const { titles, chips } = render();
    expect(titles()).toEqual(['Test cases']);
    expect(chips()[0]).toContain('testcase:');
  });

  it('groups matches by kind and proposes the kinds that have matches, with counts', () => {
    const { el, type, chips } = render();
    type('login');
    const groups = [...el.querySelectorAll('.sd__group-title')].map(g => g.textContent?.trim());
    expect(groups).toContain('Features');
    expect(groups).toContain('Test models');
    expect(chips().join(' ')).toMatch(/model: 1/);
  });

  it('limits to one kind with a prefix and shows it as a chip', () => {
    const { el, type, titles } = render();
    type('testcase: password');
    expect(titles()).toEqual(['Wrong password shows an error']);
    expect(el.querySelector('.sd__scope')?.textContent).toContain('Test cases');
  });

  it('completes the kind on Tab', () => {
    const { el, type, key } = render();
    type('password');
    key('Tab');
    expect(el.querySelector('input')!.value).toMatch(/^testcase: password/);
  });

  it('proposes the completion of a started kind word', () => {
    const { type, chips } = render();
    type('te');
    expect(chips().some(c => c.startsWith('testcase:'))).toBe(true);
  });

  it('opens the active result on Enter and remembers it', () => {
    const { type, key } = render();
    type('tc: valid');
    key('Enter');
    expect(opened).toEqual(['testcase:2']);
    expect(remember).toHaveBeenCalledWith('testcase:2');
    expect(close).toHaveBeenCalled();
  });

  it('moves with the arrow keys', () => {
    const { type, key, el } = render();
    type('tc: a');
    key('ArrowDown');
    expect(el.querySelector('[role=option][aria-selected=true]')?.id).toBe('sd-opt-1');
  });

  it('says so when nothing matches, and when test cases are loading or failed', () => {
    const r = render('loading');
    r.type('zzzzqq');
    expect(r.el.textContent).toContain('Nothing found for');
    expect(r.el.textContent).toContain('Loading test cases');
  });

  it('warns when some test cases could not be loaded', () => {
    const r = render('error');
    expect(r.el.textContent).toContain('could not be loaded');
  });
});
