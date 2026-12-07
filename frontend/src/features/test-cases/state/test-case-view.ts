import type { TestCaseRow, TestCaseRowQuery } from '../../../core/api/org-api';
import { StateTest, TestCategory, TestPolarity } from '../../models/state/model-editor.store';
import { testFromApi } from '../../models/state/model-mapping';

/**
 * Pure view logic for the cross-project Test Cases page. The server filters, sorts and pages (ADR 0069);
 * this file turns the filters into a query and a server row into a table row. Free of Angular.
 */

/** One row of the cross-project test case table. */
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
  test: StateTest;
}

export type LinkFilter = 'all' | 'implemented' | 'unimplemented' | 'backlog' | 'none';

export interface TestCaseFilters {
  projectId: string;    // 'all' or an id
  componentId: string;  // 'all' or an id
  featureId: string;    // 'all' or an id
  modelId: string;      // 'all' or an id
  categories: TestCategory[];  // empty = every category
  polarity: 'all' | TestPolarity;
  links: LinkFilter;
  search: string;
}

export const EMPTY_FILTERS: TestCaseFilters = {
  projectId: 'all', componentId: 'all', featureId: 'all', modelId: 'all',
  categories: [], polarity: 'all', links: 'all', search: '',
};

/** The server sorts by number (the ID column), name or last change. */
export type SortKey = 'ref' | 'name' | 'updated';
export type SortDir = 'asc' | 'desc';
export interface SortState { key: SortKey; dir: SortDir }

const SERVER_SORT: Record<SortKey, string> = { ref: 'number', name: 'name', updated: 'updated' };

export const CATEGORY_ORDER: TestCategory[] = ['unit', 'integration', 'feature'];

/** Rows the grid asks for in one request. */
export const PAGE_SIZE = 100;

export function activeFilterCount(f: TestCaseFilters): number {
  return [
    f.projectId !== 'all', f.componentId !== 'all', f.featureId !== 'all', f.modelId !== 'all',
    f.categories.length > 0, f.polarity !== 'all', f.links !== 'all', f.search.trim() !== '',
  ].filter(Boolean).length;
}

/** The query of `GET /test-cases` for these filters and this sort. */
export function toQuery(f: TestCaseFilters, s: SortState): TestCaseRowQuery {
  const id = (v: string) => (v === 'all' ? undefined : v);
  return {
    projectId: id(f.projectId), componentId: id(f.componentId),
    featureId: id(f.featureId), modelId: id(f.modelId),
    category: f.categories.length ? f.categories.join(',') : undefined,
    polarity: id(f.polarity), links: id(f.links),
    q: f.search.trim() || undefined,
    sort: `${SERVER_SORT[s.key]}:${s.dir}`,
  };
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
    test: testFromApi(r.testCase, r.number, r.modelId),
  };
}
