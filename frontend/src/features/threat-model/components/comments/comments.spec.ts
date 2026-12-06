import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ThreatModelApi } from '../../../../core/api/threat-model-api';
import { ConfirmService } from '../../../../core/ui/confirm';
import { ThreatModelStore } from '../../state/threat-model.store';
import { CommentsComponent } from './comments';

const c = (over = {}) => ({ id: 'c1', targetKind: 'threat', targetId: 't1', body: 'Please review', author: 'anna', assignee: 'ben', resolved: false, createdAt: '2026-12-01T00:00:00Z', updatedAt: 'x', ...over });

async function mount(list = [c()]) {
  const api = {
    comments: vi.fn(async () => list),
    addComment: vi.fn(async () => c({ id: 'c2', body: 'New one' })),
    patchComment: vi.fn(async () => c({ resolved: true })),
    deleteComment: vi.fn(async () => undefined),
  };
  const confirm = { danger: vi.fn(async () => true) };
  TestBed.configureTestingModule({
    providers: [
      { provide: ThreatModelApi, useValue: api }, { provide: ConfirmService, useValue: confirm },
      { provide: ThreatModelStore, useValue: { id: signal('tm1') } },
    ],
  });
  const fixture = TestBed.createComponent(CommentsComponent);
  fixture.componentRef.setInput('kind', 'threat');
  fixture.componentRef.setInput('targetId', 't1');
  await fixture.whenStable();
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const button = (t: string) => [...root.querySelectorAll('button')].find(b => b.textContent?.includes(t) || b.getAttribute('aria-label')?.includes(t))!;
  return { fixture, root, api, confirm, button };
}

describe('CommentsComponent', () => {
  it('lists comments with author, assignee and the open count', async () => {
    const { root, api } = await mount();
    expect(api.comments).toHaveBeenCalledWith('tm1', 'threat', 't1');
    const text = (root.textContent ?? '').replace(/\s+/g, ' ');
    expect(text).toContain('Please review');
    expect(text).toContain('anna, 2026-12-01 , assigned to ben');
    expect(text).toContain('(1 open)');
  });

  it('adds a comment only when there is text, and resolves and deletes one', async () => {
    const { fixture, root, api, confirm, button } = await mount();
    expect(button('Add comment').disabled).toBe(true);
    const ta = root.querySelector('textarea')!;
    ta.value = 'New one';
    ta.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    button('Add comment').click();
    await fixture.whenStable();
    expect(api.addComment).toHaveBeenCalledWith('tm1', { targetKind: 'threat', targetId: 't1', body: 'New one', assignee: null });
    button('Resolve the comment by anna').click();
    await fixture.whenStable();
    expect(api.patchComment).toHaveBeenCalledWith('tm1', 'c1', { resolved: true });
    button('Delete the comment by anna').click();
    await fixture.whenStable();
    expect(confirm.danger).toHaveBeenCalled();
    expect(api.deleteComment).toHaveBeenCalledWith('tm1', 'c1');
  });
});
