import { DrItem } from '../../../core/api/dr-api';

export const WINDOWS = ['1h', '4h', '24h', '3d', '1w'] as const;
export type Window = (typeof WINDOWS)[number];

export const WINDOW_LABEL: Record<Window, string> = {
  '1h': '1 hour', '4h': '4 hours', '24h': '24 hours', '3d': '3 days', '1w': '1 week',
};

export const WINDOW_MINUTES: Record<Window, number> = {
  '1h': 60, '4h': 240, '24h': 1440, '3d': 4320, '1w': 10080,
};

export const RATING_LABEL = ['', 'Minor', 'Moderate', 'High', 'Severe'];

export interface BiaRow {
  process: string;
  /** Highest rating over all categories, per window; 0 when nothing is rated. */
  ratings: Record<Window, number>;
  /** Number of impact entries behind the row. */
  entries: number;
}

/** One row per business process; each cell is the worst rating of any category in that window. */
export function biaMatrix(items: DrItem[]): BiaRow[] {
  const rows = new Map<string, BiaRow>();
  for (const i of items) {
    const name = String(i.data['processName'] ?? '').trim();
    const w = i.data['timeWindow'] as Window;
    if (!name || !WINDOWS.includes(w)) continue;
    const key = name.toLowerCase();
    const row = rows.get(key) ?? {
      process: name, entries: 0, ratings: { '1h': 0, '4h': 0, '24h': 0, '3d': 0, '1w': 0 },
    };
    row.ratings[w] = Math.max(row.ratings[w], Number(i.data['rating'] ?? 0));
    row.entries += 1;
    rows.set(key, row);
  }
  return [...rows.values()];
}

/**
 * The first window in which a process suffers at least `tolerance` (default: high), in minutes:
 * a suggestion for how long an outage may last. `null` when no window reaches it.
 */
export function suggestedMtpd(row: BiaRow, tolerance = 3): number | null {
  const w = WINDOWS.find(x => row.ratings[x] >= tolerance);
  return w ? WINDOW_MINUTES[w] : null;
}

/** The service must survive the least tolerant process: the smallest suggestion over all rows. */
export function serviceMtpd(rows: BiaRow[], tolerance = 3): number | null {
  const all = rows.map(r => suggestedMtpd(r, tolerance)).filter((m): m is number => m !== null);
  return all.length ? Math.min(...all) : null;
}

export function formatMinutes(m: number): string {
  if (m % 1440 === 0) return `${m / 1440} day${m === 1440 ? '' : 's'}`;
  if (m % 60 === 0) return `${m / 60} hour${m === 60 ? '' : 's'}`;
  return `${m} min`;
}

export function ratingVariant(r: number): 'neutral' | 'information' | 'warning' | 'danger' {
  return r >= 4 ? 'danger' : r === 3 ? 'warning' : r === 2 ? 'information' : 'neutral';
}
