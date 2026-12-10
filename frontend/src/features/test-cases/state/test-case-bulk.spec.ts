import type { TestCase } from '../../../core/api/api.types';
import { MAX_TAGS, inputOf, withStatus, withTag, withoutTag } from './test-case-bulk';

const tc = (over: Partial<TestCase> = {}): TestCase => ({
  id: 't1', version: 4, featureId: 'f1', name: 'Pay', origin: 'manual', status: 'draft', tags: ['smoke', 'Unit'],
  description: 'd', priority: 'high', threatIds: ['th1'],
  steps: [{ order: 1, action: 'a', expected: 'b', data: { x: 1 } }, { order: 2, action: 'c', expected: 'd' }],
  assignments: [{ testCaseId: 't1', modelId: 'm1', stateId: 's1' }],
  ...over,
}) as unknown as TestCase;

describe('test case bulk edits', () => {
  it('saves a test case back as it is: no ids or computed fields, the assignment targets and the step data kept', () => {
    const input = inputOf(tc());
    expect(input).toEqual({
      name: 'Pay', description: 'd', priority: 'high', status: 'draft', tags: ['smoke', 'Unit'], threatIds: ['th1'],
      steps: [{ action: 'a', expected: 'b', data: { x: 1 } }, { action: 'c', expected: 'd' }],
      assignments: [{ modelId: 'm1', stateId: 's1' }],
    });
    expect(input).not.toHaveProperty('id');
    expect(input).not.toHaveProperty('version');
  });

  it('changes the status only when it differs, and keeps everything else', () => {
    expect(withStatus(tc(), 'draft')).toBeNull();
    expect(withStatus(tc({ status: undefined }), 'draft')).toBeNull();
    const out = withStatus(tc(), 'approved')!;
    expect(out.status).toBe('approved');
    expect(out.tags).toEqual(['smoke', 'Unit']);
  });

  it('adds a tag once, in any case, and not beyond the limit', () => {
    expect(withTag(tc(), 'unit')).toBeNull();
    expect(withTag(tc(), 'nightly')!.tags).toEqual(['smoke', 'Unit', 'nightly']);
    expect(withTag(tc({ tags: Array.from({ length: MAX_TAGS }, (_, i) => `t${i}`) }), 'one-more')).toBeNull();
  });

  it('removes a tag in any case, and says nothing changed when it is not there', () => {
    expect(withoutTag(tc(), 'UNIT')!.tags).toEqual(['smoke']);
    expect(withoutTag(tc(), 'absent')).toBeNull();
  });
});
