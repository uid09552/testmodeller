/**
 * The data table of a test case as text, one row per line with cells between `|` as in a Gherkin `Examples` table:
 *
 *     | user | pw |
 *     | ann  | x1 |
 *
 * The first line holds the column names. `\|` is a `|` inside a cell. Limits follow the API (ADR 0076).
 */
export interface DataTableValue { columns: string[]; rows: string[][] }

export const MAX_DATA_ROWS = 50;
export const MAX_DATA_COLUMNS = 10;
const MAX_CELL = 200;

function cells(line: string): string[] {
  const t = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  const out: string[] = [];
  let cur = '';
  for (let i = 0; i < t.length; i++) {
    if (t[i] === '\\' && (t[i + 1] === '|' || t[i + 1] === '\\')) { cur += t[++i]; continue; }
    if (t[i] === '|') { out.push(cur.trim()); cur = ''; continue; }
    cur += t[i];
  }
  out.push(cur.trim());
  return out;
}

/** The table, `null` for empty text, or the sentence that says what to change. */
export function parseDataTable(text: string): DataTableValue | null | string {
  const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
  if (lines.length === 0) return null;
  const columns = cells(lines[0]);
  if (columns.length > MAX_DATA_COLUMNS) return `At most ${MAX_DATA_COLUMNS} columns.`;
  const seen = new Set<string>();
  for (const c of columns) {
    if (!/^[A-Za-z0-9_-]{1,200}$/.test(c)) return `Column "${c}" may only have letters, digits, _ and -.`;
    if (seen.has(c.toLowerCase())) return `Column "${c}" is used twice.`;
    seen.add(c.toLowerCase());
  }
  const rows = lines.slice(1).map(cells);
  if (rows.length === 0) return 'Add at least one row under the column names.';
  if (rows.length > MAX_DATA_ROWS) return `At most ${MAX_DATA_ROWS} rows.`;
  const bad = rows.findIndex(r => r.length !== columns.length);
  if (bad >= 0) return `Row ${bad + 1} has ${rows[bad].length} cells, the table has ${columns.length} columns.`;
  if (rows.some(r => r.some(c => c.length > MAX_CELL))) return `A cell is longer than ${MAX_CELL} characters.`;
  return { columns, rows };
}

const esc = (c: string): string => c.replace(/\\/g, '\\\\').replace(/\|/g, '\\|');

/** The text form of a table, for the editor. */
export function formatDataTable(t: DataTableValue | undefined): string {
  if (!t) return '';
  return [t.columns, ...t.rows].map(r => `| ${r.map(esc).join(' | ')} |`).join('\n');
}
