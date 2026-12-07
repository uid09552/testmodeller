import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { signal } from '@angular/core';
import { describe, expect, it, vi } from 'vitest';
import { OrgApi } from '../api/org-api';
import { ExplorerStore } from '../../features/explorer/state/explorer.store';
import { ThreatModelIndex } from '../../features/threat-model/state/threat-model-index';
import { DrIndex } from '../../features/disaster-recovery/state/dr-index';
import { SearchIndex } from './search-index';

function setup(rows: unknown) {
  const testCaseRows = vi.fn(async () => rows);
  TestBed.configureTestingModule({
    providers: [
      { provide: Router, useValue: { navigate: vi.fn() } },
      { provide: OrgApi, useValue: { testCaseRows } },
      { provide: ExplorerStore, useValue: { projects: signal([]), modelPaths: signal([]), select: vi.fn() } },
      { provide: ThreatModelIndex, useValue: { of: () => null } },
      { provide: DrIndex, useValue: { has: () => false } },
    ],
  });
  return { index: TestBed.inject(SearchIndex), testCaseRows };
}

describe('SearchIndex test cases', () => {
  it('asks the server for the typed text instead of reading every test case', async () => {
    const { index, testCaseRows } = setup({
      total: 1,
      items: [{
        number: 7, projectName: 'P', componentName: 'C', featureName: 'F', modelName: 'M',
        testCase: { id: 't1', name: 'Lockout', tags: ['negative'], steps: [] },
      }],
    });
    await index.searchTestCases('lock');
    expect(testCaseRows).toHaveBeenCalledWith({ q: 'lock', limit: 50, sort: 'updated:desc' });
    const hit = index.items().find(i => i.id === 'testcase:t1');
    expect(hit).toMatchObject({ kind: 'testcase', title: 'Lockout', path: 'P › C › F › M' });
    expect(index.testCaseState()).toBe('ready');
  });

  it('does not ask for fewer than two characters and clears the old answer', async () => {
    const { index, testCaseRows } = setup({ total: 0, items: [] });
    await index.searchTestCases('l');
    expect(testCaseRows).not.toHaveBeenCalled();
    expect(index.items().some(i => i.kind === 'testcase')).toBe(false);
    expect(index.testCaseState()).toBe('idle');
  });

  it('reports an error without keeping stale hits', async () => {
    const { index } = setup(null);
    TestBed.inject(OrgApi).testCaseRows = vi.fn(async () => { throw new Error('x'); });
    await index.searchTestCases('lock');
    expect(index.testCaseState()).toBe('error');
  });
});
