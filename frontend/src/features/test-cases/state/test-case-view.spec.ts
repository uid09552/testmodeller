import { describe, expect, it } from 'vitest';
import type { TestCaseRow } from '../../../core/api/org-api';
import {
  EMPTY_FILTERS, activeFilterCount, refOf, toQuery, toTestRow, toggleSort,
} from './test-case-view';

describe('test case view', () => {
  it('turns the filters into the query of the paged list', () => {
    expect(toQuery(EMPTY_FILTERS, { key: 'ref', dir: 'asc' })).toEqual({
      projectId: undefined, componentId: undefined, featureId: undefined, modelId: undefined,
      category: undefined, polarity: undefined, links: undefined, q: undefined, sort: 'number:asc',
    });
    const q = toQuery({
      ...EMPTY_FILTERS, projectId: 'p1', categories: ['unit', 'feature'], polarity: 'negative',
      links: 'none', search: ' lock ',
    }, { key: 'name', dir: 'desc' });
    expect(q).toMatchObject({
      projectId: 'p1', category: 'unit,feature', polarity: 'negative', links: 'none', q: 'lock', sort: 'name:desc',
    });
  });

  it('counts the active filters and toggles the sort', () => {
    expect(activeFilterCount(EMPTY_FILTERS)).toBe(0);
    expect(activeFilterCount({ ...EMPTY_FILTERS, search: 'x', links: 'backlog' })).toBe(2);
    expect(toggleSort({ key: 'ref', dir: 'asc' }, 'ref')).toEqual({ key: 'ref', dir: 'desc' });
    expect(toggleSort({ key: 'ref', dir: 'desc' }, 'name')).toEqual({ key: 'name', dir: 'asc' });
  });

  it('shows a server row with its number and its place', () => {
    const row = toTestRow({
      number: 12, projectId: 'p', projectName: 'P', componentId: 'c', componentName: 'C', featureName: 'F',
      modelId: 'm', modelName: 'Login', stateId: 's', stateName: 'Locked',
      testCase: {
        id: 't', version: 1, featureId: 'f', name: 'Lockout', tags: ['security', 'negative'], steps: [],
        assignments: [{ testCaseId: 't', modelId: 'm', stateId: 's' }],
      },
    } as TestCaseRow);
    expect(row).toMatchObject({
      ref: refOf(12), featureId: 'f', modelId: 'm', modelName: 'Login', stateLabel: 'Locked', nodeId: 's',
    });
    expect(row.test).toMatchObject({ name: 'Lockout', polarity: 'negative', category: 'feature' });
  });

  it('marks a test case without a state assignment as not assigned', () => {
    const row = toTestRow({
      number: 1, projectId: 'p', projectName: 'P', componentId: 'c', componentName: 'C', featureName: 'F',
      testCase: { id: 't', version: 1, featureId: 'f', name: 'N', steps: [], assignments: [] },
    } as unknown as TestCaseRow);
    expect(row.modelName).toBe('Not assigned');
    expect(row.modelId).toBe('');
  });
});
