import { describe, expect, it } from 'vitest';
import type { TestCaseRow } from '../../../core/api/org-api';
import type { StateTest } from '../../models/state/model-editor.store';
import {
  EMPTY_COLUMNS, EMPTY_FILTERS, activeFilterCount, adoText, filterParams, groupParams, linksOf, refOf,
  sortParam, toTestRow, toggleSort,
} from './test-case-view';

const withColumns = (columns: Partial<typeof EMPTY_COLUMNS>, search = '') =>
  ({ columns: { ...EMPTY_COLUMNS, ...columns }, search });

describe('test case view', () => {
  it('turns the column filters into the lists of the paged list', () => {
    expect(filterParams(EMPTY_FILTERS)).toEqual({});
    const f = withColumns({ polarity: ['negative'], category: ['unit', 'feature'], links: ['azure-devops'], project: ['p1', 'p2'] }, ' lock ');
    expect(filterParams(f)).toEqual({
      polarity: 'negative', category: 'unit,feature', links: 'azure-devops', projectId: 'p1,p2', q: 'lock',
    });
  });

  it('leaves out the filter of a column for its own value list', () => {
    const f = withColumns({ polarity: ['negative'], status: ['approved'] });
    expect(filterParams(f, 'polarity')).toEqual({ status: 'approved' });
  });

  it('loads a group with its key as the filter of the grouped field', () => {
    expect(groupParams('polarity', 'negative')).toEqual({ polarity: 'negative' });
    expect(groupParams('feature', 'f1')).toEqual({ featureId: 'f1' });
    expect(groupParams('links', 'azure-devops')).toEqual({ links: 'azure-devops' });
  });

  it('counts the active filters and toggles the sort', () => {
    expect(activeFilterCount(EMPTY_FILTERS)).toBe(0);
    expect(activeFilterCount(withColumns({ status: ['draft'], origin: ['ai'] }, 'x'))).toBe(3);
    expect(toggleSort({ key: 'ref', dir: 'asc' }, 'ref')).toEqual({ key: 'ref', dir: 'desc' });
    expect(toggleSort({ key: 'ref', dir: 'desc' }, 'name')).toEqual({ key: 'name', dir: 'asc' });
    expect(sortParam({ key: 'polarity', dir: 'desc' })).toEqual({ sort: 'type:desc' });
  });

  it('recognises Azure DevOps links by host and says what they point to', () => {
    const test = (backlogUrl: string, implementationUrl = '') => ({ backlogUrl, implementationUrl }) as StateTest;
    expect(linksOf(test('https://dev.azure.com/org/proj/_workitems/edit/42'))).toEqual([
      { kind: 'azure-devops', role: 'Backlog', text: 'Work item 42', url: 'https://dev.azure.com/org/proj/_workitems/edit/42' },
    ]);
    expect(linksOf(test('', 'https://org.visualstudio.com/p/_git/repo/pullrequest/7'))[0])
      .toMatchObject({ kind: 'azure-devops', role: 'Implementation', text: 'Pull request 7' });
    expect(linksOf(test('https://example.com/browse/X-1'))[0])
      .toMatchObject({ kind: 'other', text: 'example.com' });
    expect(linksOf(test('javascript:alert(1)', 'not a url'))).toEqual([]);
    expect(linksOf(test('https://evil.example/dev.azure.com/x'))[0].kind).toBe('other');
    expect(adoText(new URL('https://dev.azure.com/o/p/_git/r'))).toBe('Repository');
  });

  it('shows a server row with its number, status, origin and place', () => {
    const row = toTestRow({
      number: 12, projectId: 'p', projectName: 'P', componentId: 'c', componentName: 'C', featureName: 'F',
      modelId: 'm', modelName: 'Login', stateId: 's', stateName: 'Locked',
      testCase: {
        id: 't', version: 1, featureId: 'f', name: 'Lockout', tags: ['unit', 'negative'], steps: [],
        status: 'approved', origin: 'ai',
        assignments: [{ testCaseId: 't', modelId: 'm', stateId: 's' }],
      },
    } as TestCaseRow);
    expect(row).toMatchObject({
      ref: refOf(12), featureId: 'f', modelId: 'm', modelName: 'Login', stateLabel: 'Locked', nodeId: 's',
      status: 'approved', origin: 'ai',
    });
    expect(row.test).toMatchObject({ name: 'Lockout', polarity: 'negative', category: 'unit' });
  });

  it('marks a test case without a state assignment as not assigned', () => {
    const row = toTestRow({
      number: 1, projectId: 'p', projectName: 'P', componentId: 'c', componentName: 'C', featureName: 'F',
      testCase: { id: 't', version: 1, featureId: 'f', name: 'N', steps: [], assignments: [] },
    } as unknown as TestCaseRow);
    expect(row.modelName).toBe('Not assigned');
    expect(row.modelId).toBe('');
    expect(row.status).toBe('draft');
  });
});
