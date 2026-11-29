import { Variable } from '../../../../core/api/api.types';
import { draftProblems, emptyPartition, emptyVariable, fromDrafts, toDrafts } from './variables-draft';

const AGE: Variable = {
  name: 'age', type: 'integer', initial: 30,
  partitions: [{ name: 'minor', valid: false, min: 0, max: 17 }, { name: 'adult', valid: true, min: 18, max: 65 }],
};
const ROLE: Variable = {
  name: 'role', type: 'string',
  partitions: [{ name: 'known', valid: true, values: ['admin', 'user'] }, { name: 'bad', valid: false, values: ['root'] }],
};
const FLAG: Variable = { name: 'on', type: 'boolean', initial: true, partitions: [{ name: 'both', valid: true, values: [true, false] }] };

describe('variable drafts (ADR 0026)', () => {
  it('round-trip the variables and their partitions through what is typed', () => {
    expect(fromDrafts(toDrafts([AGE, FLAG]))).toEqual([AGE, FLAG]);
    // Strings keep their values; an empty-string value has no text, so it drops out of the list.
    expect(fromDrafts(toDrafts([ROLE]))[0].partitions![0].values).toEqual(['admin', 'user']);
  });

  it('turn typed text into typed values and leave out what is empty', () => {
    const d = [{ ...emptyVariable(), name: 'n', type: 'integer' as const, initial: ' 7 ',
      partitions: [{ ...emptyPartition(), name: 'ok', min: 1, max: 9 }] }];
    expect(fromDrafts(d)).toEqual([{ name: 'n', type: 'integer', initial: 7, partitions: [{ name: 'ok', valid: true, min: 1, max: 9 }] }]);
    expect(fromDrafts([{ ...emptyVariable(), name: 'x' }])).toEqual([{ name: 'x', type: 'integer' }]);
  });

  it('report what would be refused, by name', () => {
    expect(draftProblems(toDrafts([AGE, ROLE, FLAG]))).toEqual([]);
    const bad = [
      { ...emptyVariable(), name: '1bad' },
      { ...emptyVariable(), name: 'dup' },
      { ...emptyVariable(), name: 'dup', initial: 'x' },
      { ...emptyVariable(), name: 'r', type: 'integer' as const, partitions: [{ ...emptyPartition(), name: 'a', min: 5, max: 1 }, { ...emptyPartition(), name: 'b' }] },
      { ...emptyVariable(), name: 's', type: 'string' as const, partitions: [{ ...emptyPartition(), name: 'empty' }] },
      { ...emptyVariable(), name: 'b', type: 'boolean' as const, initial: 'maybe', partitions: [{ ...emptyPartition(), name: 'v', values: 'yes' }] },
    ];
    const text = draftProblems(bad).join('\n');
    for (const part of ['identifier', 'used twice', 'whole number', 'above the largest', 'smallest and a largest', 'at least one value', 'true or false']) {
      expect(text, part).toContain(part);
    }
  });
});
