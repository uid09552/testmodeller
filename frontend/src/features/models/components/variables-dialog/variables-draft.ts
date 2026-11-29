import { Partition, Variable } from '../../../../core/api/api.types';

/** A partition as typed: integers by range, strings and booleans by a comma-separated list. */
export interface PartitionDraft {
  name: string;
  valid: boolean;
  min: number | null;
  max: number | null;
  values: string;
}

/** A variable as typed in the dialog. */
export interface VariableDraft {
  name: string;
  type: Variable['type'];
  initial: string;
  partitions: PartitionDraft[];
}

export const VARIABLE_TYPES: Variable['type'][] = ['boolean', 'integer', 'string'];

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

export function toDrafts(variables: Variable[]): VariableDraft[] {
  return variables.map(v => ({
    name: v.name,
    type: v.type,
    initial: v.initial === undefined || v.initial === null ? '' : String(v.initial),
    partitions: (v.partitions ?? []).map(p => ({
      name: p.name,
      valid: p.valid !== false,
      min: p.min ?? null,
      max: p.max ?? null,
      values: (p.values ?? []).map(x => String(x)).join(', '),
    })),
  }));
}

export function emptyVariable(): VariableDraft {
  return { name: '', type: 'integer', initial: '', partitions: [] };
}

export function emptyPartition(): PartitionDraft {
  return { name: '', valid: true, min: null, max: null, values: '' };
}

function list(text: string): string[] {
  return [...new Set(text.split(',').map(t => t.trim()).filter(Boolean))];
}

function initialOf(d: VariableDraft): unknown {
  const t = d.initial.trim();
  if (t === '') return undefined;
  if (d.type === 'integer') return Number(t);
  if (d.type === 'boolean') return t === 'true';
  return d.initial;
}

function partitionOf(type: Variable['type'], p: PartitionDraft): Partition {
  const out: Partition = { name: p.name.trim(), valid: p.valid };
  if (type === 'integer') {
    if (p.min !== null) out.min = p.min;
    if (p.max !== null) out.max = p.max;
  } else if (type === 'boolean') {
    out.values = list(p.values).map(v => v === 'true');
  } else {
    out.values = list(p.values);
  }
  return out;
}

/** The variables the drafts describe, as the API takes them. */
export function fromDrafts(drafts: VariableDraft[]): Variable[] {
  return drafts.map(d => {
    const v: Variable = { name: d.name.trim(), type: d.type };
    const initial = initialOf(d);
    if (initial !== undefined) v.initial = initial;
    if (d.partitions.length) v.partitions = d.partitions.map(p => partitionOf(d.type, p));
    return v;
  });
}

/** Problems worth showing before saving; the server validates again (`BAD_PARTITION`, `BAD_VARIABLE`). */
export function draftProblems(drafts: VariableDraft[]): string[] {
  const problems: string[] = [];
  const names = new Set<string>();
  for (const d of drafts) {
    const label = d.name.trim() || 'A variable';
    if (!IDENTIFIER.test(d.name.trim())) problems.push(`${label}: the name must be an identifier (letters, digits, underscore).`);
    else if (names.has(d.name.trim())) problems.push(`${label}: the name is used twice.`);
    names.add(d.name.trim());
    if (d.type === 'integer' && d.initial.trim() !== '' && !Number.isInteger(Number(d.initial))) {
      problems.push(`${label}: the initial value must be a whole number.`);
    }
    if (d.type === 'boolean' && !['', 'true', 'false'].includes(d.initial.trim())) {
      problems.push(`${label}: the initial value must be true or false.`);
    }
    for (const p of d.partitions) {
      const where = `${label}, partition ${p.name.trim() || '(no name)'}`;
      if (!p.name.trim()) problems.push(`${where}: give the partition a name.`);
      if (d.type === 'integer') {
        if (p.min === null || p.max === null) problems.push(`${where}: give both a smallest and a largest value.`);
        else if (p.min > p.max) problems.push(`${where}: the smallest value is above the largest.`);
      } else if (list(p.values).length === 0) {
        problems.push(`${where}: list at least one value.`);
      } else if (d.type === 'boolean' && !list(p.values).every(v => v === 'true' || v === 'false')) {
        problems.push(`${where}: values must be true or false.`);
      }
    }
  }
  return problems;
}
