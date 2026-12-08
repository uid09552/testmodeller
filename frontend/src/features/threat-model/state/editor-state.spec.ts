import { TestBed } from '@angular/core/testing';
import { ConfirmService } from '../../../core/ui/confirm';
import { EditorState } from './editor-state';

interface Item { id: string; version: number }
interface Draft { name: string }

describe('EditorState.requestClose', () => {
  const make = (answer: boolean) => {
    const ask = vi.fn().mockResolvedValue(answer);
    TestBed.configureTestingModule({ providers: [{ provide: ConfirmService, useValue: { ask } }] });
    const editor = TestBed.runInInjectionContext(() =>
      new EditorState<Item, Draft>(async () => undefined, async () => undefined));
    return { editor, ask };
  };

  it('closes an untouched draft at once, without asking', async () => {
    const { editor, ask } = make(false);
    editor.open(null, { name: '' });
    await editor.requestClose();
    expect(ask).not.toHaveBeenCalled();
    expect(editor.editing()).toBeNull();
  });

  it('asks before throwing a changed draft away, and keeps it open on "no"', async () => {
    const { editor, ask } = make(false);
    editor.open(null, { name: '' });
    editor.editing()!.draft.name = 'typed';
    expect(editor.dirty).toBe(true);
    await editor.requestClose();
    expect(ask).toHaveBeenCalledOnce();
    expect(editor.editing()).not.toBeNull();
  });

  it('discards a changed draft when confirmed', async () => {
    const { editor } = make(true);
    editor.open(null, { name: '' });
    editor.editing()!.draft.name = 'typed';
    await editor.requestClose();
    expect(editor.editing()).toBeNull();
  });
});
