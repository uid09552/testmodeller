import type { TestCaseRowQuery, TestField, TestValue } from '../../../core/api/org-api';
import { groupParams, TestRow } from './test-case-view';

/** One line of the table: a group header or a test case. */
export type TestLine =
  | { kind: 'group'; id: string; group: TestValue; collapsed: boolean }
  | { kind: 'row'; id: string; row: TestRow };

/** A run of consecutive table rows that are test cases of one group (or of the whole list). */
interface Segment { group: TestValue | null; start: number; count: number }

export type Piece =
  | { kind: 'header'; group: TestValue }
  | { kind: 'fetch'; group: TestValue | null; offset: number; limit: number };

/**
 * Where everything sits in the flat row space the lazy grid scrolls through (as in ADR 0047): with groups,
 * each group is a header line followed by its test cases unless it is collapsed.
 */
export class TestLayout {
  readonly length: number;
  private readonly headers = new Map<number, TestValue>();
  private readonly segments: Segment[] = [];

  constructor(groups: TestValue[] | null, total: number, readonly collapsed: ReadonlySet<string> = new Set()) {
    if (!groups) {
      this.segments.push({ group: null, start: 0, count: total });
      this.length = total;
      return;
    }
    let i = 0;
    for (const g of groups) {
      this.headers.set(i++, g);
      if (!collapsed.has(g.key)) {
        this.segments.push({ group: g, start: i, count: g.count });
        i += g.count;
      }
    }
    this.length = i;
  }

  /** The pieces that fill rows `from` to `to` (exclusive): a header, or a range of a segment to fetch. */
  pieces(from: number, to: number): Piece[] {
    const out: Piece[] = [];
    const end = Math.min(to, this.length);
    let i = from;
    while (i < end) {
      const header = this.headers.get(i);
      if (header) {
        out.push({ kind: 'header', group: header });
        i++;
        continue;
      }
      const seg = this.segments.find(s => i >= s.start && i < s.start + s.count);
      if (!seg) break;
      const stop = Math.min(end, seg.start + seg.count);
      out.push({ kind: 'fetch', group: seg.group, offset: i - seg.start, limit: stop - i });
      i = stop;
    }
    return out;
  }
}

/** Answers a page of test cases for the given query parameters. */
export type FetchRows = (query: TestCaseRowQuery) => Promise<{ rows: TestRow[] }>;

/** Loads rows `from` to `to` of the layout: one request per piece of a segment, in parallel. */
export async function loadLines(
  layout: TestLayout, from: number, to: number,
  base: TestCaseRowQuery, by: TestField | null, fetch: FetchRows,
): Promise<TestLine[]> {
  const parts = await Promise.all(layout.pieces(from, to).map(async (p): Promise<TestLine[]> => {
    if (p.kind === 'header') {
      return [{ kind: 'group', id: `group:${p.group.key}`, group: p.group, collapsed: layout.collapsed.has(p.group.key) }];
    }
    const query = {
      ...base,
      ...(by && p.group ? groupParams(by, p.group.key) : {}),
      offset: p.offset,
      limit: p.limit,
    };
    const { rows } = await fetch(query);
    return rows.map(row => ({ kind: 'row', id: row.test.id, row }));
  }));
  return parts.flat();
}
