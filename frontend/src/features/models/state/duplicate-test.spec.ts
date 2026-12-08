import { ModelEditorStore } from './model-editor.store';

describe('duplicateTest', () => {
  it('copies a test case right after the original with a new id and number, and can be undone', () => {
    const store = new ModelEditorStore();
    const n = store.addNode('initial');
    const a = store.addTest(n.id, 'Login')!;
    store.addTest(n.id, 'Logout');
    const copy = store.duplicateTest(n.id, a.id)!;
    const tests = store.nodes().find(x => x.id === n.id)!.tests;
    expect(tests.map(t => t.name)).toEqual(['Login', 'Login (copy)', 'Logout']);
    expect(copy.id).not.toBe(a.id);
    expect(new Set(tests.map(t => t.seq)).size).toBe(3);
    store.undo();
    expect(store.nodes().find(x => x.id === n.id)!.tests).toHaveLength(2);
  });

  it('does nothing for an unknown test case', () => {
    const store = new ModelEditorStore();
    const n = store.addNode('initial');
    expect(store.duplicateTest(n.id, 'nope')).toBeNull();
  });
});
