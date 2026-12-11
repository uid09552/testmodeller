import { formatDataTable, parseDataTable } from './data-table-text';

describe('data table text', () => {
  it('parses columns and rows, with or without outer bars', () => {
    expect(parseDataTable('| user | pw |\n| ann | x1 |\nbob | z')).toEqual({
      columns: ['user', 'pw'], rows: [['ann', 'x1'], ['bob', 'z']],
    });
  });

  it('is empty for empty text', () => {
    expect(parseDataTable('  \n ')).toBeNull();
  });

  it('keeps an escaped bar inside a cell and round-trips', () => {
    const t = { columns: ['a', 'b'], rows: [['x|y', 'back\\slash']] };
    expect(parseDataTable(formatDataTable(t))).toEqual(t);
    expect(formatDataTable(undefined)).toBe('');
  });

  it('says what to change', () => {
    expect(parseDataTable('| a b |\n| 1 |')).toContain('letters, digits');
    expect(parseDataTable('| a | A |\n| 1 | 2 |')).toContain('used twice');
    expect(parseDataTable('| a |')).toContain('at least one row');
    expect(parseDataTable('| a | b |\n| 1 |')).toContain('Row 1 has 1 cells');
    expect(parseDataTable(`| a |\n${Array.from({ length: 51 }, () => '| 1 |').join('\n')}`)).toContain('At most 50 rows');
    expect(parseDataTable(`| ${Array.from({ length: 11 }, (_, i) => `c${i}`).join(' | ')} |\n`)).toContain('At most 10 columns');
  });
});
