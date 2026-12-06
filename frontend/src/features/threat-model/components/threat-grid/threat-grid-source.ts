import type { Threat, ThreatGroup, ThreatGroupBy } from '../../../../core/api/threat-model-api';

/** The filters of the threat table; an empty list or text means "any" (ADR 0047). */
export interface ThreatFilters {
  q: string;
  status: string[];
  category: string[];
  origin: string[];
  /** Current risk levels, or `none` for not assessed. */
  level: string[];
  target: string[];
  flag: string[];
  /** Hand-set priorities (STRIDE review). */
  priority: string[];
}

export const NO_FILTERS: ThreatFilters = {
  q: '', status: [], category: [], origin: [], level: [], target: [], flag: [], priority: [],
};

/** A sort column as the server names it, with its direction. */
export interface SortSpec { field: string; dir: 'asc' | 'desc' }

/** One line of the table: a group header or a threat. */
export type ThreatLine =
  | { kind: 'group'; id: string; group: ThreatGroup; collapsed: boolean }
  | { kind: 'row'; id: string; threat: Threat };

/** The query parameters of the filters; empty filters are left out. */
export function filterParams(f: ThreatFilters): Record<string, string> {
  const p: Record<string, string> = {};
  const q = f.q.trim();
  if (q) p['q'] = q;
  for (const k of ['status', 'category', 'origin', 'level', 'target', 'flag', 'priority'] as const) {
    if (f[k].length) p[k] = f[k].join(',');
  }
  return p;
}

/** The filter that loads one group's threats: its key as the filter of the grouped field. */
export function groupParams(by: ThreatGroupBy, key: string): Record<string, string> {
  switch (by) {
    case 'currentLevel': return { level: key, levelView: 'current' };
    case 'inherentLevel': return { level: key, levelView: 'inherent' };
    default: return { [by]: key };
  }
}

export function sortParam(sort: SortSpec[]): Record<string, string> {
  return sort.length ? { sort: sort.map(s => `${s.field}:${s.dir}`).join(',') } : {};
}

/** A run of consecutive table rows that are threats of one group (or of the whole list). */
interface Segment { group: ThreatGroup | null; start: number; count: number }

/**
 * Where everything sits in the flat row space the lazy grid scrolls through: with groups, each
 * group is a header line followed by its threats unless it is collapsed.
 */
export class ThreatLayout {
  readonly length: number;
  private readonly headers = new Map<number, ThreatGroup>();
  private readonly segments: Segment[] = [];

  constructor(groups: ThreatGroup[] | null, total: number, readonly collapsed: ReadonlySet<string> = new Set()) {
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

  /**
   * The pieces that fill rows `from` to `to` (exclusive), in order: a header, or a range of a
   * segment to fetch with `offset` and `limit`.
   */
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

export type Piece =
  | { kind: 'header'; group: ThreatGroup }
  | { kind: 'fetch'; group: ThreatGroup | null; offset: number; limit: number };

/** Answers a page of threats for the given query parameters. */
export type FetchPage = (params: Record<string, string>) => Promise<{ items: Threat[] }>;

/**
 * Loads rows `from` to `to` of the layout: one request per piece of a segment, in parallel,
 * with the filters, the group's filter and the sort.
 */
export async function loadLines(
  layout: ThreatLayout, from: number, to: number,
  base: Record<string, string>, by: ThreatGroupBy | null, fetch: FetchPage,
): Promise<ThreatLine[]> {
  const parts = await Promise.all(layout.pieces(from, to).map(async (p): Promise<ThreatLine[]> => {
    if (p.kind === 'header') {
      return [{ kind: 'group', id: `group:${p.group.key}`, group: p.group, collapsed: layout.collapsed.has(p.group.key) }];
    }
    const params = {
      ...base,
      ...(by && p.group ? groupParams(by, p.group.key) : {}),
      offset: String(p.offset),
      limit: String(p.limit),
    };
    const page = await fetch(params);
    return page.items.map(t => ({ kind: 'row', id: t.id, threat: t }));
  }));
  return parts.flat();
}
