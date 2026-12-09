import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, Router } from '@angular/router';
import { of } from 'rxjs';
import { OrgApi } from '../../../core/api/org-api';
import { ConfirmService } from '../../../core/ui/confirm';
import { ToastService } from '../../../core/ui/toast';
import { ExplorerStore } from '../../explorer/state/explorer.store';
import { ProjectScope } from '../../../core/layout/project-scope';
import { TestRow } from '../state/test-case-view';
import { TestCaseListPageComponent } from './test-case-list-page';

const row = (id: string) => ({ test: { id }, ref: id.slice(0, 2) }) as unknown as TestRow;

describe('TestCaseListPageComponent selection menu', () => {
  function setup(deleteTestCase: ReturnType<typeof vi.fn>) {
    const show = vi.fn();
    TestBed.configureTestingModule({
      providers: [
        { provide: OrgApi, useValue: { deleteTestCase } },
        { provide: ToastService, useValue: { show } },
        { provide: ConfirmService, useValue: { danger: vi.fn().mockResolvedValue(true) } },
        { provide: ExplorerStore, useValue: { loaded: signal(false), projects: signal([]), modelPaths: signal([]) } },
        { provide: ProjectScope, useValue: { projectId: signal<string | null>(null) } },
        { provide: ActivatedRoute, useValue: { queryParamMap: of(convertToParamMap({})) } },
        { provide: Router, useValue: { navigate: vi.fn() } },
      ],
    });
    TestBed.overrideComponent(TestCaseListPageComponent, { set: { template: '', imports: [] } });
    return { show, page: TestBed.createComponent(TestCaseListPageComponent).componentInstance };
  }

  it('deletes every ticked test case after one confirmation and reports the count', async () => {
    const del = vi.fn().mockResolvedValue(undefined);
    const { show, page } = setup(del);
    await page.removeMany([row('aa1'), row('bb2')]);
    expect(del).toHaveBeenCalledTimes(2);
    expect(show).toHaveBeenCalledWith({ type: 'success', message: '2 test cases were removed.' });
  });

  it('names how many could not be deleted and keeps going', async () => {
    const del = vi.fn().mockRejectedValueOnce(new Error('x')).mockResolvedValue(undefined);
    const { show, page } = setup(del);
    await page.removeMany([row('aa1'), row('bb2'), row('cc3')]);
    expect(show.mock.calls[0][0].type).toBe('warning');
    expect(show.mock.calls[0][0].message).toContain('2 of 3 test cases deleted, 1 could not be');
  });
});
