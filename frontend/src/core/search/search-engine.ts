/**
 * The matching and ranking of the global search. Pure: no Angular, no I/O.
 *
 * What makes it forgiving: case and accents do not matter; every word of the query must match (in any
 * order); a word matches as a whole word, as the start of a word, inside a word, as an abbreviation
 * ("lgn" finds "Login") and with one typo ("logn", "loign"); earlier and tighter matches rank higher.
 */

export type Kind = 'page' | 'project' | 'component' | 'feature' | 'model' | 'testcase' | 'threat' | 'dr';

/** What a kind is called, the words that select it (`testcase:`), and what it is for. */
export interface KindInfo { kind: Kind; label: string; plural: string; icon: string; aliases: string[]; hint: string }

export const KINDS: readonly KindInfo[] = [
  { kind: 'testcase', label: 'Test case', plural: 'Test cases', icon: 'fact_check', aliases: ['testcase', 'tc', 'test', 'case'],
    hint: 'Search the test cases of every model' },
  { kind: 'model', label: 'Test model', plural: 'Test models', icon: 'schema', aliases: ['model', 'tm'],
    hint: 'Open a state model in the editor' },
  { kind: 'feature', label: 'Feature', plural: 'Features', icon: 'description', aliases: ['feature', 'scenario'],
    hint: 'Features of the components' },
  { kind: 'component', label: 'Component', plural: 'Components', icon: 'apps', aliases: ['component', 'comp'],
    hint: 'Components of the projects' },
  { kind: 'project', label: 'Project', plural: 'Projects', icon: 'folder', aliases: ['project', 'service', 'proj'],
    hint: 'Projects, which are also IT services' },
  { kind: 'threat', label: 'Threat model', plural: 'Threat models', icon: 'shield', aliases: ['threat', 'tra', 'risk', 'security'],
    hint: 'Threat risk analysis of a project' },
  { kind: 'dr', label: 'Disaster recovery', plural: 'Disaster recovery', icon: 'health_and_safety',
    aliases: ['dr', 'recovery', 'disaster'], hint: 'Disaster recovery pages of a project' },
  { kind: 'page', label: 'Page', plural: 'Pages', icon: 'arrow_forward', aliases: ['page', 'go', 'goto', 'nav'],
    hint: 'Go to a page' },
];

export function kindInfo(kind: Kind): KindInfo { return KINDS.find(k => k.kind === kind)!; }

/** Lower case, accents removed, so "Café" matches "cafe". */
export function normalize(s: string): string {
  return s.normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase();
}

export function tokens(s: string): string[] {
  return normalize(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

/** A parsed query: an optional kind scope (`testcase: login`) and the free text after it. */
export interface ParsedQuery { scope: Kind | null; text: string; scopeWord: string | null }

export function parseQuery(input: string): ParsedQuery {
  const m = /^\s*([a-zA-Z][\w-]*)\s*:\s*(.*)$/s.exec(input);
  if (m) {
    const word = m[1].toLowerCase();
    const info = KINDS.find(k => k.aliases.includes(word));
    if (info) return { scope: info.kind, text: m[2], scopeWord: word };
  }
  return { scope: null, text: input, scopeWord: null };
}

/** Kinds whose aliases start with what is typed before a colon is typed: "te" proposes `testcase:`. */
export function scopeCompletions(input: string): KindInfo[] {
  const word = normalize(input.trim());
  if (!word || /[:\s]/.test(word)) return [];
  return KINDS.filter(k => k.aliases.some(a => a.startsWith(word) && a !== word));
}

// ── Matching ─────────────────────────────────────────────────────────────────

/** Edit distance up to one (insert, delete, replace, swap of neighbours), or false. */
export function withinOneEdit(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  if (a.length === b.length) {
    if (a.slice(i + 1) === b.slice(i + 1)) return true; // one replaced
    return a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2); // two swapped
  }
  return a.length > b.length ? a.slice(i + 1) === b.slice(i) : b.slice(i + 1) === a.slice(i);
}

interface WordMatch { score: number; from: number; to: number }

/** How well one query word matches one word of the text; null when it does not. */
function matchWord(q: string, word: string, at: number): WordMatch | null {
  if (word === q) return { score: 100, from: at, to: at + q.length };
  if (word.startsWith(q)) return { score: 80 - Math.min(20, word.length - q.length), from: at, to: at + q.length };
  const i = word.indexOf(q);
  if (i > 0 && q.length >= 3) return { score: 45, from: at + i, to: at + i + q.length };
  if (q.length >= 4 && withinOneEdit(q, word.slice(0, q.length)) || (q.length >= 4 && withinOneEdit(q, word))) {
    return { score: 30, from: at, to: at + Math.min(word.length, q.length) };
  }
  if (q.length >= 3 && q.length <= word.length) {
    // An abbreviation: the letters in order, the first one starting the word ("lgn" in "login").
    if (word[0] === q[0]) {
      let j = 0;
      const hits: number[] = [];
      for (let k = 0; k < word.length && j < q.length; k++) if (word[k] === q[j]) { hits.push(k); j++; }
      if (j === q.length) return { score: 22, from: at + hits[0], to: at + hits[hits.length - 1] + 1 };
    }
  }
  return null;
}

export interface Match { score: number; ranges: [number, number][] }

/**
 * Match every word of the query against the text (positions refer to the normalised text, which has the same
 * length as the original for the letters this app uses). Null when a word has no match.
 */
export function matchText(text: string, queryWords: string[]): Match | null {
  const norm = normalize(text);
  const words: { w: string; at: number }[] = [];
  for (const m of norm.matchAll(/[\p{L}\p{N}]+/gu)) words.push({ w: m[0], at: m.index ?? 0 });
  let total = 0;
  const ranges: [number, number][] = [];
  for (const q of queryWords) {
    let best: WordMatch | null = null;
    for (const { w, at } of words) {
      const m = matchWord(q, w, at);
      if (m && (!best || m.score > best.score)) best = m;
    }
    if (!best) {
      // A phrase that spans a separator ("log in" typed as "login") still counts as a plain substring.
      const i = norm.replace(/[^\p{L}\p{N}]/gu, '').indexOf(q);
      if (q.length >= 3 && i >= 0) { total += 20; continue; }
      return null;
    }
    total += best.score;
    ranges.push([best.from, best.to]);
  }
  // Earlier is better, and so is a text that is mostly the query.
  const first = ranges.length ? Math.min(...ranges.map(r => r[0])) : 0;
  total += Math.max(0, 10 - first / 4);
  total += Math.max(0, 10 - (norm.length - queryWords.join('').length) / 8);
  return { score: total / queryWords.length, ranges: mergeRanges(ranges) };
}

function mergeRanges(r: [number, number][]): [number, number][] {
  const s = [...r].sort((a, b) => a[0] - b[0]);
  const out: [number, number][] = [];
  for (const x of s) {
    const last = out[out.length - 1];
    if (last && x[0] <= last[1]) last[1] = Math.max(last[1], x[1]); else out.push([x[0], x[1]]);
  }
  return out;
}

/** Split a text into plain and matched parts, for highlighting. */
export function highlight(text: string, ranges: [number, number][]): { text: string; hit: boolean }[] {
  if (!ranges.length) return [{ text, hit: false }];
  const parts: { text: string; hit: boolean }[] = [];
  let at = 0;
  for (const [a, b] of ranges) {
    if (a > at) parts.push({ text: text.slice(at, a), hit: false });
    parts.push({ text: text.slice(a, Math.min(b, text.length)), hit: true });
    at = b;
  }
  if (at < text.length) parts.push({ text: text.slice(at), hit: false });
  return parts.filter(p => p.text);
}

// ── Ranking items ─────────────────────────────────────────────────────────────

export interface SearchItem {
  /** Stable across loads, so a recent choice can be found again. */
  id: string;
  kind: Kind;
  title: string;
  /** Where it is: "Webshop › Accounts › Login". */
  path?: string;
  /** More words to match, shown nowhere (steps, tags, description). */
  keywords?: string;
  /** Opens the item. */
  go: () => void;
}

export interface Hit { item: SearchItem; score: number; titleRanges: [number, number][]; pathRanges: [number, number][] }

export interface RankOptions { limit?: number; recent?: readonly string[] }

/** The items that match the words, best first. Title matches count more than path, path more than keywords. */
export function rank(items: readonly SearchItem[], text: string, opts: RankOptions = {}): Hit[] {
  const words = tokens(text);
  const recent = opts.recent ?? [];
  if (!words.length) {
    return items.map(item => ({ item, score: recencyBonus(item, recent), titleRanges: [], pathRanges: [] }))
      .filter(h => h.score > 0).sort((a, b) => b.score - a.score).slice(0, opts.limit ?? 50);
  }
  const hits: Hit[] = [];
  for (const item of items) {
    const title = matchText(item.title, words);
    let score: number;
    let pathRanges: [number, number][] = [];
    let titleRanges: [number, number][] = [];
    if (title) {
      score = title.score * 1.5;
      titleRanges = title.ranges;
    } else {
      // Words may be split between title and path ("login webshop"), or live in the keywords only.
      const all = matchText(`${item.title} ${item.path ?? ''} ${item.keywords ?? ''}`, words);
      if (!all) continue;
      score = all.score * 0.7;
      const t = matchText(item.title, words.filter(w => matchText(item.title, [w])));
      if (t) titleRanges = t.ranges;
      const p = item.path ? matchText(item.path, words.filter(w => matchText(item.path!, [w]))) : null;
      if (p) pathRanges = p.ranges;
    }
    hits.push({ item, score: score + recencyBonus(item, recent), titleRanges, pathRanges });
  }
  return hits.sort((a, b) => b.score - a.score || a.item.title.localeCompare(b.item.title)).slice(0, opts.limit ?? 50);
}

function recencyBonus(item: SearchItem, recent: readonly string[]): number {
  const i = recent.indexOf(item.id);
  return i < 0 ? 0 : 12 - i;
}
