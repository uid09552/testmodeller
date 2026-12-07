import type { TestCaseRow, TestCaseRowQuery, TestField, TestValue } from '../../../core/api/org-api';
import { StateTest } from '../../models/state/model-editor.store';
import { testFromApi } from '../../models/state/model-mapping';

/**
 * Pure view logic for the test-centric Test Cases page: the filters and how they become a query, the
 * links of a test case and a server row as a table row. The server filters, sorts, counts and pages
 * (ADR 0069, 0070). Free of Angular.
 */

/** One row of the test case table. */
export interface TestRow {
  projectId: string;
  projectName: string;
  componentId: string;
  componentName: string;
  featureId: string;
  featureName: string;
  modelId: string;
  modelName: string;
  stateLabel: string;
  nodeId: string;
  ref: string;
  status: string;
  origin: string;
  test: StateTest;
}

/** The columns that have an Excel-style filter, with the field the server counts them by. */
export interface FilterColumn { field: TestField; param: string; title: string }

export const FILTER_COLUMNS: FilterColumn[] = [
  { field: 'polarity', param: 'polarity', title: 'Type' },
  { field: 'category', param: 'category', title: 'Category' },
  { field: 'status', param: 'status', title: 'Status' },
  { field: 'origin', param: 'origin', title: 'Origin' },
  { field: 'links', param: 'links', title: 'Azure DevOps link' },
  { field: 'project', param: 'projectId', title: 'Project' },
  { field: 'component', param: 'componentId', title: 'Component' },
  { field: 'feature', param: 'featureId', title: 'Scenario' },
];

/** Selected values per column; an empty list means every value. */
export type ColumnFilters = Record<TestField, string[]>;

export interface TestCaseFilters {
  columns: ColumnFilters;
  search: string;
}

export const EMPTY_COLUMNS: ColumnFilters = {
  polarity: [], category: [], status: [], origin: [], links: [], project: [], component: [], feature: [],
};
export const EMPTY_FILTERS: TestCaseFilters = { columns: EMPTY_COLUMNS, search: '' };

/** The server sorts by the stable number, the name, the type, the category, the status and the origin. */
export type SortKey = 'ref' | 'name' | 'polarity' | 'category' | 'status' | 'origin';
export type SortDir = 'asc' | 'desc';
export interface SortState { key: SortKey; dir: SortDir }

const SERVER_SORT: Record<SortKey, string> = {
  ref: 'number', name: 'name', polarity: 'type', category: 'category', status: 'status', origin: 'origin',
};

/** What the table can be grouped by; `none` is no grouping. */
export type GroupKey = 'none' | TestField;

export const GROUP_OPTIONS: { value: GroupKey; label: string }[] = [
  { value: 'none', label: 'No grouping' },
  { value: 'polarity', label: 'Type' },
  { value: 'category', label: 'Category' },
  { value: 'status', label: 'Status' },
  { value: 'origin', label: 'Origin' },
  { value: 'links', label: 'Azure DevOps link' },
  { value: 'project', label: 'Project' },
  { value: 'component', label: 'Component' },
  { value: 'feature', label: 'Scenario' },
];

/** Rows the grid asks for in one request. */
export const PAGE_SIZE = 100;

export function activeFilterCount(f: TestCaseFilters): number {
  return FILTER_COLUMNS.filter(c => f.columns[c.field].length > 0).length + (f.search.trim() ? 1 : 0);
}

/** The filter parameters of the server, without the filter of `skip` (a column's own list) or with `group` added. */
export function filterParams(f: TestCaseFilters, skip?: TestField): TestCaseRowQuery {
  const q: TestCaseRowQuery = {};
  for (const c of FILTER_COLUMNS) {
    if (c.field !== skip && f.columns[c.field].length) q[c.param] = f.columns[c.field].join(',');
  }
  const text = f.search.trim();
  if (text) q['q'] = text;
  return q;
}

/** The filter that loads one group's rows: the group's key as the filter of the grouped field. */
export function groupParams(by: TestField, key: string): TestCaseRowQuery {
  const column = FILTER_COLUMNS.find(c => c.field === by)!;
  return { [column.param]: key };
}

export function sortParam(s: SortState): TestCaseRowQuery {
  return { sort: `${SERVER_SORT[s.key]}:${s.dir}` };
}

export function toggleSort(current: SortState, key: SortKey): SortState {
  return current.key === key
    ? { key, dir: current.dir === 'asc' ? 'desc' : 'asc' }
    : { key, dir: 'asc' };
}

/** The displayed id of a test case: its stable number. */
export function refOf(number: number): string {
  return `TC-${number}`;
}

// ── Links (Azure DevOps) ─────────────────────────────────────────────────────

export interface TestLink {
  kind: 'azure-devops' | 'other';
  /** Which of the two links of a test case this is. */
  role: 'Backlog' | 'Implementation';
  /** `Work item 42`, `Pull request 7`, `Repository`, or the host. */
  text: string;
  url: string;
}

const ADO_HOST = /^(dev\.azure\.com|([^.]+\.)+visualstudio\.com)$/i;

/** A web link, or null for anything that is not http(s). */
function webUrl(raw: string | undefined | null): URL | null {
  try {
    const u = new URL((raw ?? '').trim());
    return u.protocol === 'https:' || u.protocol === 'http:' ? u : null;
  } catch {
    return null;
  }
}

/** What an Azure DevOps address points to: a work item, a pull request or a repository. */
export function adoText(u: URL): string {
  const path = u.pathname;
  const item = /\/_workitems\/edit\/(\d+)/i.exec(path) ?? /\/_workitems\/(\d+)/i.exec(path);
  if (item) return `Work item ${item[1]}`;
  const pr = /\/pullrequest\/(\d+)/i.exec(path);
  if (pr) return `Pull request ${pr[1]}`;
  if (/\/_git\//i.test(path)) return 'Repository';
  if (/\/_testManagement|\/_testPlans/i.test(path)) return 'Test plan';
  return 'Azure DevOps';
}

/** The backlog and implementation links of a test case, Azure DevOps ones recognised by their host. */
export function linksOf(t: StateTest): TestLink[] {
  const out: TestLink[] = [];
  for (const [role, raw] of [['Backlog', t.backlogUrl], ['Implementation', t.implementationUrl]] as const) {
    const u = webUrl(raw);
    if (!u) continue;
    const ado = ADO_HOST.test(u.hostname);
    out.push({ kind: ado ? 'azure-devops' : 'other', role, text: ado ? adoText(u) : u.hostname, url: u.href });
  }
  return out;
}

// ── Server rows ──────────────────────────────────────────────────────────────

/** A server row as a table row; a test case without a state assignment has an empty model and state. */
export function toTestRow(r: TestCaseRow): TestRow {
  return {
    projectId: r.projectId,
    projectName: r.projectName,
    componentId: r.componentId,
    componentName: r.componentName,
    featureId: r.testCase.featureId,
    featureName: r.featureName,
    modelId: r.modelId ?? '',
    modelName: r.modelName ?? 'Not assigned',
    stateLabel: r.stateName ?? '',
    nodeId: r.stateId ?? '',
    ref: refOf(r.number),
    status: r.testCase.status ?? 'draft',
    origin: r.testCase.origin ?? 'manual',
    test: testFromApi(r.testCase, r.number, r.modelId),
  };
}

export type { TestValue };
