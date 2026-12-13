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
  function setup(deleteTestCase: ReturnType<typeof vi.fn>, extra: Record<string, unknown> = {}, ask = true, text: string | null = null) {
    const show = vi.fn();
    const danger = vi.fn().mockResolvedValue(true);
    TestBed.configureTestingModule({
      providers: [
        { provide: OrgApi, useValue: { deleteTestCase, ...extra } },
        { provide: ToastService, useValue: { show } },
        { provide: ConfirmService, useValue: { danger, ask: vi.fn().mockResolvedValue(ask), text: vi.fn().mockResolvedValue(text) } },
        { provide: ExplorerStore, useValue: { loaded: signal(false), projects: signal([{ id: 'p1', name: 'P', expanded: true, components: [{ id: 'c1', name: 'Comp', features: [{ id: 'f2', name: 'Other' }] }] }]), modelPaths: signal([]) } },
        { provide: ProjectScope, useValue: { projectId: signal<string | null>(null) } },
        { provide: ActivatedRoute, useValue: { queryParamMap: of(convertToParamMap({})) } },
        { provide: Router, useValue: { navigate: vi.fn() } },
      ],
    });
    TestBed.overrideComponent(TestCaseListPageComponent, { set: { template: '', imports: [] } });
    return { show, danger, page: TestBed.createComponent(TestCaseListPageComponent).componentInstance };
  }

  it('deletes every ticked test case at once, without a confirmation, and offers Undo', async () => {
    const del = vi.fn().mockResolvedValue(undefined);
    const { show, page, danger } = setup(del);
    await page.removeMany([row('aa1'), row('bb2')]);
    expect(danger).not.toHaveBeenCalled();
    expect(del).toHaveBeenCalledTimes(2);
    const toast = show.mock.calls[0][0];
    expect(toast.message).toBe('2 test cases were deleted.');
    expect(toast.action.label).toBe('Undo');
  });

  it('restores what was deleted when Undo is pressed', async () => {
    const restore = vi.fn().mockResolvedValue({});
    const { show, page } = setup(vi.fn().mockResolvedValue(undefined), { restoreTestCase: restore });
    await page.removeMany([row('aa1'), row('bb2')]);
    show.mock.calls[0][0].action.run();
    await vi.waitFor(() => expect(restore).toHaveBeenCalledTimes(2));
    expect(restore.mock.calls.map(c => c[0])).toEqual(['aa1', 'bb2']);
    await vi.waitFor(() => expect(show.mock.calls.at(-1)![0].message).toBe('2 test cases are back.'));
  });

  it('says in words when Undo could not restore everything', async () => {
    const restore = vi.fn().mockRejectedValueOnce(new Error('x')).mockResolvedValue({});
    const { show, page } = setup(vi.fn().mockResolvedValue(undefined), { restoreTestCase: restore });
    await page.removeMany([row('aa1'), row('bb2')]);
    show.mock.calls[0][0].action.run();
    await vi.waitFor(() => expect(show.mock.calls.at(-1)![0].type).toBe('error'));
    expect(show.mock.calls.at(-1)![0].message).toContain('1 of 2 test cases restored, 1 could not be');
  });

  it('names how many could not be deleted and offers Undo for the others', async () => {
    const del = vi.fn().mockRejectedValueOnce(new Error('x')).mockResolvedValue(undefined);
    const { show, page } = setup(del);
    await page.removeMany([row('aa1'), row('bb2'), row('cc3')]);
    expect(show.mock.calls[0][0].type).toBe('warning');
    expect(show.mock.calls[0][0].message).toContain('2 of 3 test cases deleted, 1 could not be');
    expect(show.mock.calls[1][0].action.label).toBe('Undo');
  });

  it('deletes one test case at once and offers Undo', async () => {
    const del = vi.fn().mockResolvedValue(undefined);
    const { show, page, danger } = setup(del);
    await page.removeRow(row('aa1'));
    expect(danger).not.toHaveBeenCalled();
    expect(del).toHaveBeenCalledWith('aa1');
    expect(show.mock.calls[0][0].action.label).toBe('Undo');
  });

  const tcOf = (id: string, over = {}) => ({
    id, version: 2, featureId: 'f1', name: id, status: 'draft', tags: [], steps: [], assignments: [], ...over,
  });
  const prow = (id: string, featureId = 'f1') =>
    ({ test: { id }, ref: id, projectId: 'p1', featureId }) as unknown as TestRow;

  it('offers status, tags, move and delete for several ticked rows', () => {
    const { page } = setup(vi.fn());
    const labels = page.selectionActions([prow('a'), prow('b')]).map(a => a.label);
    expect(labels).toEqual(['Status', 'Add tag…', 'Remove tag…', 'Move to feature', 'Delete 2']);
  });

  it('sets a status on every ticked case and skips the ones that have it', async () => {
    const getTestCase = vi.fn(async (id: string) => tcOf(id, { status: id === 'a' ? 'approved' : 'draft' }));
    const replaceTestCase = vi.fn().mockResolvedValue({});
    const { show, page } = setup(vi.fn(), { getTestCase, replaceTestCase });
    const status = page.selectionActions([prow('a'), prow('b')])[0].children!;
    await status.find(c => c.label === 'Approved')!.run!();
    expect(replaceTestCase).toHaveBeenCalledTimes(1);
    expect(replaceTestCase.mock.calls[0][0]).toBe('b');
    expect(replaceTestCase.mock.calls[0][2].status).toBe('approved');
    expect(show.mock.calls[0][0].message).toContain('1 of 2 test cases changed, 1 already so');
  });

  it('adds a tag asked for in a dialog', async () => {
    const getTestCase = vi.fn(async (id: string) => tcOf(id));
    const replaceTestCase = vi.fn().mockResolvedValue({});
    const { page } = setup(vi.fn(), { getTestCase, replaceTestCase }, true, 'smoke');
    await page.selectionActions([prow('a'), prow('b')])[1].run!();
    expect(replaceTestCase).toHaveBeenCalledTimes(2);
    expect(replaceTestCase.mock.calls[0][2].tags).toEqual(['smoke']);
  });

  it('does nothing when the tag dialog is cancelled', async () => {
    const replaceTestCase = vi.fn();
    const { page } = setup(vi.fn(), { getTestCase: vi.fn(), replaceTestCase }, true, null);
    await page.selectionActions([prow('a'), prow('b')])[2].run!();
    expect(replaceTestCase).not.toHaveBeenCalled();
  });

  it('moves the cases to the chosen feature after a confirmation and reports failures', async () => {
    const moveTestCase = vi.fn().mockRejectedValueOnce(new Error('x')).mockResolvedValue({});
    const { show, page } = setup(vi.fn(), { moveTestCase });
    const move = page.selectionActions([prow('a'), prow('b'), prow('c', 'f2')])[3];
    await move.children![0].children![0].run!();
    expect(moveTestCase).toHaveBeenCalledTimes(2);
    expect(show.mock.calls[0][0].type).toBe('warning');
  });

  it('does not move when the confirmation is declined', async () => {
    const moveTestCase = vi.fn();
    const { page } = setup(vi.fn(), { moveTestCase }, false);
    await page.selectionActions([prow('a'), prow('b')])[3].children![0].children![0].run!();
    expect(moveTestCase).not.toHaveBeenCalled();
  });

  it('opens the selection menu from the N selected button, also for one ticked row', () => {
    const { page } = setup(vi.fn());
    const ev = new MouseEvent('click');
    page.openSelectionMenu(ev);
    expect(page.menuHeading()).toBe('');
    page.selected.set([prow('a')]);
    page.openSelectionMenu(ev);
    expect(page.menuHeading()).toBe('1 test case selected');
    page.selected.set([prow('a'), prow('b')]);
    page.openSelectionMenu(ev);
    expect(page.menuHeading()).toBe('2 test cases selected');
  });

  it('cannot move rows of several projects', () => {
    const { page } = setup(vi.fn());
    const other = { test: { id: 'z' }, ref: 'z', projectId: 'p2', featureId: 'f9' } as unknown as TestRow;
    expect(page.selectionActions([prow('a'), other])[3].disabled).toBe(true);
  });

  it('saves search, column filters without the project, sort and grouping as a view', () => {
    const { page } = setup(vi.fn());
    page.setColumn('status', ['approved']);
    page.setColumn('project', ['p1']);
    page.groupBy.set('feature' as never);
    const state = page.viewState();
    expect(state['columns']).toEqual(expect.objectContaining({ status: ['approved'] }));
    expect(state['columns']).not.toHaveProperty('project');
    expect(state['groupBy']).toBe('feature');
  });

  it('applies a view and keeps the project of the drawer; unknown values are ignored', () => {
    const { page } = setup(vi.fn());
    page.setColumn('project', ['p1']);
    page.applyView({ search: 'login', columns: { status: ['draft'], project: ['other'], bogus: ['x'] }, sort: { key: 'name', dir: 'desc' }, groupBy: 'nonsense' });
    expect(page.filters().search).toBe('login');
    expect(page.filters().columns.status).toEqual(['draft']);
    expect(page.filters().columns.project).toEqual(['p1']);
    expect(page.sort()).toEqual({ key: 'name', dir: 'desc' });
    expect(page.groupBy()).toBe('none');
  });
});
