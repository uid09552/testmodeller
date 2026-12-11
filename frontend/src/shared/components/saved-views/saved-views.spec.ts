import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ApiError } from '../../../core/api/api-error';
import { OrgApi, SavedView } from '../../../core/api/org-api';
import { ConfirmService } from '../../../core/ui/confirm';
import { settle } from '../../../core/ui/testing';
import { ToastService } from '../../../core/ui/toast';
import { axeViolations } from '../../../testing/axe';
import { SavedViewsComponent, stableJson } from './saved-views';

const view = (id: string, name: string, state: Record<string, unknown> = {}): SavedView =>
  ({ id, name, area: 'threats', state, createdAt: '', updatedAt: '' }) as SavedView;

describe('stableJson', () => {
  it('ignores key order and undefined values', () => {
    expect(stableJson({ b: 1, a: [{ d: 1, c: undefined }] })).toBe(stableJson({ a: [{ d: 1 }], b: 1 }));
    expect(stableJson({ a: 1 })).not.toBe(stableJson({ a: 2 }));
  });
});

describe('SavedViewsComponent', () => {
  async function render(over: Partial<Record<string, unknown>> = {}, text: string | null = 'Open', danger = true) {
    const api = {
      listViews: vi.fn().mockResolvedValue([view('v1', 'Critical', { level: ['critical'] })]),
      createView: vi.fn(async (_p: string, area: string, name: string, state: Record<string, unknown>) => ({ ...view('v2', name, state), area })),
      updateView: vi.fn(async (_p: string, id: string, name: string, state?: Record<string, unknown>) => view(id, name, state ?? {})),
      deleteView: vi.fn().mockResolvedValue(undefined),
      ...over,
    };
    const show = vi.fn();
    TestBed.configureTestingModule({
      providers: [
        { provide: OrgApi, useValue: api },
        { provide: ToastService, useValue: { show } },
        { provide: ConfirmService, useValue: { text: vi.fn().mockResolvedValue(text), danger: vi.fn().mockResolvedValue(danger) } },
      ],
    });
    @Component({
      imports: [SavedViewsComponent],
      template: `<tm-saved-views [projectId]="'p1'" area="threats" [current]="current()" (apply)="applied.push($event)" label="threats" />`,
    })
    class Host { readonly current = signal<Record<string, unknown>>({ level: ['high'] }); applied: unknown[] = []; }
    const f = TestBed.createComponent(Host);
    await settle(f);
    const sv = f.debugElement.children[0].componentInstance as SavedViewsComponent;
    return { f, api, show, sv, host: f.componentInstance };
  }

  it('loads the views of the project and area', async () => {
    const { api, sv } = await render();
    expect(api.listViews).toHaveBeenCalledWith('p1', 'threats');
    expect(sv.views().map(v => v.name)).toEqual(['Critical']);
  });

  it('applies a view by emitting its state, and shows which view the list is on', async () => {
    const { f, sv, host } = await render();
    sv.applyView(sv.views()[0]);
    expect(host.applied).toEqual([{ level: ['critical'] }]);
    expect(sv.activeName()).toBeNull();
    host.current.set({ level: ['critical'] });
    await settle(f);
    expect(sv.activeName()).toBe('Critical');
  });

  it('saves the current state under the name asked for', async () => {
    const { api, sv, show } = await render();
    await sv.save();
    expect(api.createView).toHaveBeenCalledWith('p1', 'threats', 'Open', { level: ['high'] });
    expect(sv.views().map(v => v.name)).toEqual(['Critical', 'Open']);
    expect(show.mock.calls[0][0].message).toBe('View Open saved.');
  });

  it('saves nothing when the name dialog is cancelled', async () => {
    const { api, sv } = await render({}, null);
    await sv.save();
    expect(api.createView).not.toHaveBeenCalled();
  });

  it('says in words when the name is taken', async () => {
    const { sv, show } = await render({
      createView: vi.fn().mockRejectedValue(new ApiError('a view with this name exists', 409)),
    });
    await sv.save();
    expect(show.mock.calls[0][0].type).toBe('error');
    expect(show.mock.calls[0][0].message).toContain('a view with this name exists');
  });

  it('updates, renames and deletes (after a confirmation)', async () => {
    const { api, sv } = await render();
    const v = sv.views()[0];
    await sv.updateView(v);
    expect(api.updateView).toHaveBeenCalledWith('p1', 'v1', 'Critical', { level: ['high'] });
    await sv.renameView(v);
    expect(api.updateView).toHaveBeenLastCalledWith('p1', 'v1', 'Open');
    await sv.deleteView(v);
    expect(api.deleteView).toHaveBeenCalledWith('p1', 'v1');
    expect(sv.views()).toEqual([]);
  });

  it('keeps the view when the delete is declined', async () => {
    const { api, sv } = await render({}, 'x', false);
    await sv.deleteView(sv.views()[0]);
    expect(api.deleteView).not.toHaveBeenCalled();
  });

  it('has no axe violations', async () => {
    const { f } = await render();
    expect(await axeViolations(f.nativeElement)).toEqual([]);
  });
});
