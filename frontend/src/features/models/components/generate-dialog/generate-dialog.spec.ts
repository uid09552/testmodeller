import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { ApiError } from '../../../../core/api/api-error';
import { TestCase } from '../../../../core/api/api.types';
import { OrgApi } from '../../../../core/api/org-api';
import { GenerateDialogComponent } from './generate-dialog';
import { diffGeneration } from './generation-diff';

const tc = (name: string, steps: [string, string][] = [['a', 'b']], extra: Partial<TestCase> = {}): TestCase => ({
  id: name, version: 1, featureId: 'f', name, assignments: [],
  steps: steps.map(([action, expected]) => ({ action, expected })), ...extra,
});

const COVERAGE = { states: { covered: 3, total: 4 }, transitions: { covered: 2, total: 2 } };

describe('diffGeneration', () => {
  it('sorts names into new, changed, unchanged and dropped', () => {
    const before = [tc('A'), tc('B'), tc('C')];
    const after = [tc('A'), tc('B', [['x', 'y']]), tc('D')];
    expect(diffGeneration(before, after)).toEqual({
      added: ['D'], unchanged: ['A'], changed: ['B'], dropped: ['C'],
    });
  });
});

describe('GenerateDialogComponent', () => {
  async function render(existing: TestCase[] = []) {
    const api = {
      modelTestCases: vi.fn(async () => existing),
      getModel: vi.fn(async () => ({ states: [], transitions: [] })),
      generate: vi.fn(async (_: string, req: { save?: boolean }) => ({
        seed: 42, testCases: [tc('Path 1'), tc('Path 2')], coverage: COVERAGE,
        ...(req.save ? {} : {}),
      })),
    };
    const modal = { close: vi.fn() };
    TestBed.configureTestingModule({
      imports: [GenerateDialogComponent],
      providers: [
        { provide: OrgApi, useValue: api },
        { provide: MatDialogRef, useValue: modal },
        { provide: MAT_DIALOG_DATA, useValue: { modelId: 'm1', modelName: 'Login' } },
      ],
    });
    const f = TestBed.createComponent(GenerateDialogComponent);
    f.detectChanges();
    await f.whenStable();
    f.detectChanges();
    return { f, c: f.componentInstance, api, modal, root: f.nativeElement as HTMLElement };
  }

  it('asks for linked models only when chosen', async () => {
    const { c, api } = await render();
    await c.preview();
    expect(api.generate.mock.calls.at(-1)![1]).not.toHaveProperty('compose');
    c.setCompose(true);
    await c.preview();
    expect(api.generate.mock.calls.at(-1)![1]).toMatchObject({ compose: true });
  });

  it('asks for test data only when a strategy is chosen, with the row limit', async () => {
    const { c, api } = await render();
    await c.preview();
    expect(api.generate.mock.calls.at(-1)![1]).not.toHaveProperty('data');
    c.setData('boundary');
    c.setMaxDataRows(25);
    await c.preview();
    expect(api.generate.mock.calls.at(-1)![1]).toMatchObject({ data: 'boundary', maxDataRows: 25 });
    c.setData('nonsense');
    expect(c.testData()).toBe('boundary');
    c.setMaxDataRows(5000);
    expect(c.canRun()).toBe(false);
  });

  it('previews without saving, then saves exactly what was previewed', async () => {
    const { f, c, api, modal, root } = await render();
    await c.preview();
    f.detectChanges();
    const sent = api.generate.mock.calls.at(-1)![1] as { seed: number };
    expect(sent).toEqual({ criterion: 'transition', seed: expect.any(Number), save: false });
    expect(Number.isSafeInteger(sent.seed)).toBe(true);
    expect(root.textContent).toContain('2 test cases');
    expect(root.textContent).toContain('3 of 4 states (75 %)');
    // Save repeats the preview's seed, so the stored set is the one shown.
    await c.save();
    expect(api.generate).toHaveBeenLastCalledWith('m1', { criterion: 'transition', seed: sent.seed, save: true });
    expect(modal.close).toHaveBeenCalledWith({ saved: [expect.objectContaining({ name: 'Path 1' }), expect.anything()] });
  });

  it('sends the path length only for bounded paths, and checks the inputs', async () => {
    const { c, api } = await render();
    c.setCriterion('bounded-paths');
    c.setMaxPathLength(0);
    expect(c.canRun()).toBe(false);
    c.setMaxPathLength(5);
    c.setSeed('abc');
    expect(c.canRun()).toBe(false);
    c.setSeed('7');
    await c.preview();
    expect(api.generate).toHaveBeenLastCalledWith('m1', { criterion: 'bounded-paths', seed: 7, maxPathLength: 5, save: false });
  });

  it('sends the options of prime paths, reach-element and random walks', async () => {
    const { c, api } = await render();
    api.getModel = vi.fn(async () => ({
      states: [{ id: 's1', name: 'Start', kind: 'initial' }, { id: 's2', name: 'Done', kind: 'final' }],
      transitions: [{ id: 't1', from: 's1', to: 's2', event: 'finish' }],
    })) as never;
    await c.ngOnInit();
    expect(c.elements().map(e => e.label)).toEqual(['State: Start', 'State: Done', 'Transition: Start → Done on "finish"']);

    c.setCriterion('prime-paths');
    await c.preview();
    expect(api.generate.mock.calls.at(-1)![1]).toMatchObject({ criterion: 'prime-paths', save: false });

    c.setCriterion('reach-element');
    expect(c.canRun()).toBe(false); // an element has to be chosen
    c.setTarget('nope');
    expect(c.canRun()).toBe(false);
    c.setTarget('t1');
    await c.preview();
    expect(api.generate.mock.calls.at(-1)![1]).toMatchObject({ criterion: 'reach-element', targetId: 't1' });

    c.setCriterion('random');
    c.setStopAfter(4);
    c.setStopCoverage(80);
    await c.preview();
    expect(api.generate.mock.calls.at(-1)![1]).toMatchObject({ criterion: 'random', stopAfterTests: 4, stopAtCoverage: 80 });
    c.setStopCoverage('');
    await c.preview();
    expect('stopAtCoverage' in (api.generate.mock.calls.at(-1)![1] as object)).toBe(false);
    c.setStopAfter(0);
    expect(c.canRun()).toBe(false);
  });

  it('compares with the existing generated test cases and warns about duplicates', async () => {
    const { f, c, root } = await render([
      tc('Path 1', [['a', 'b']], { origin: 'generated', generatedFromModelId: 'm1' }),
      tc('Old', [['a', 'b']], { origin: 'generated', generatedFromModelId: 'm1' }),
      tc('Manual', [['a', 'b']], { origin: 'manual' }),
    ]);
    await c.preview();
    f.detectChanges();
    expect(root.textContent).toContain('1 new, 0 changed, 1 unchanged, 1 no longer generated');
    expect(root.querySelector('tm-message-bar')!.textContent).toContain('Saving adds all 2 again');
  });

  it('shows why generation failed and keeps the dialog open', async () => {
    const { f, c, api, modal, root } = await render();
    api.generate.mockRejectedValueOnce(new ApiError('the model has no initial state', 422));
    await c.save();
    f.detectChanges();
    expect(root.textContent).toContain('the model has no initial state');
    expect(modal.close).not.toHaveBeenCalled();
    c.cancel();
    expect(modal.close).toHaveBeenCalledWith();
  });

  it('shows the error text of a bad seed and of a missing target', async () => {
    const { f, c, root } = await render();
    c.setSeed('abc');
    f.detectChanges();
    await f.whenStable();
    f.detectChanges();
    expect(root.querySelector('mat-error')!.textContent).toContain('A whole number');
    c.setSeed('');
    c.setCriterion('reach-element');
    f.detectChanges();
    await f.whenStable();
    f.detectChanges();
    expect(root.querySelector('mat-error')!.textContent).toContain('Choose a state or transition');
  });
});
