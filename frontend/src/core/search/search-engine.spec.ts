import {
  highlight, matchText, normalize, parseQuery, rank, scopeCompletions, SearchItem, tokens, withinOneEdit,
} from './search-engine';

const item = (id: string, title: string, extra: Partial<SearchItem> = {}): SearchItem =>
  ({ id, kind: 'testcase', title, go: () => undefined, ...extra });

describe('search engine', () => {
  it('ignores case and accents', () => {
    expect(normalize('Café Über')).toBe('cafe uber');
    expect(matchText('Café', ['cafe'])).not.toBeNull();
  });

  it('tolerates one typo and abbreviations, but not nonsense', () => {
    expect(withinOneEdit('logn', 'login')).toBe(true);
    expect(withinOneEdit('loign', 'login')).toBe(true);
    expect(withinOneEdit('lxgxn', 'login')).toBe(false);
    expect(matchText('Login flow', ['logn'])).not.toBeNull();
    expect(matchText('Login flow', ['lgn'])).not.toBeNull();
    expect(matchText('Login flow', ['zzz'])).toBeNull();
  });

  it('does not match two letters inside a word, only at its start', () => {
    expect(matchText('Third failed attempt', ['te'])).toBeNull();
    expect(matchText('Test cases', ['te'])).not.toBeNull();
  });

  it('needs every word, in any order', () => {
    expect(matchText('Valid credentials open the account', ['account', 'valid'])).not.toBeNull();
    expect(matchText('Valid credentials open the account', ['account', 'locked'])).toBeNull();
  });

  it('ranks a whole word above a prefix above an inner match', () => {
    const items = [item('a', 'Unlogin'), item('b', 'Login page'), item('c', 'Logins and more'), item('d', 'Login')];
    expect(rank(items, 'login').map(h => h.item.id)).toEqual(['d', 'b', 'c', 'a']);
  });

  it('finds words that are only in the path or the keywords', () => {
    const items = [item('a', 'Wrong password', { path: 'Webshop › Accounts › Login', keywords: 'locked after three' })];
    expect(rank(items, 'webshop wrong')).toHaveLength(1);
    expect(rank(items, 'locked')).toHaveLength(1);
    expect(rank(items, 'refund')).toHaveLength(0);
  });

  it('puts recent choices first when nothing is typed', () => {
    const items = [item('a', 'A'), item('b', 'B'), item('c', 'C')];
    expect(rank(items, '', { recent: ['c', 'a'] }).map(h => h.item.id)).toEqual(['c', 'a']);
  });

  it('reads a scope word, with aliases', () => {
    expect(parseQuery('testcase: login')).toEqual({ scope: 'testcase', text: 'login', scopeWord: 'testcase' });
    expect(parseQuery('tc:login').scope).toBe('testcase');
    expect(parseQuery('TM: flow').scope).toBe('model');
    expect(parseQuery('unknown: x')).toEqual({ scope: null, text: 'unknown: x', scopeWord: null });
    expect(parseQuery('plain text').scope).toBeNull();
  });

  it('proposes scopes for a started word', () => {
    expect(scopeCompletions('te').map(k => k.kind)).toContain('testcase');
    expect(scopeCompletions('mod').map(k => k.kind)).toEqual(['model']);
    expect(scopeCompletions('testcase')).toEqual([]);
    expect(scopeCompletions('two words')).toEqual([]);
  });

  it('splits a text for highlighting', () => {
    const m = matchText('Login flow', ['flow'])!;
    expect(highlight('Login flow', m.ranges)).toEqual([{ text: 'Login ', hit: false }, { text: 'flow', hit: true }]);
    expect(tokens('Hello, World-1')).toEqual(['hello', 'world', '1']);
  });
});
