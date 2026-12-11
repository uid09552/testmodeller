import type { TestCase, TestCaseInput } from '../../../core/api/api.types';

/**
 * The quick edits of the Test Cases selection menu (#175), as pure functions over a stored test case: each returns the
 * input to save back (the whole test case, since the API replaces it), or `null` when nothing would change.
 */

export type BulkStatus = 'draft' | 'approved' | 'deprecated';
export const BULK_STATUSES: readonly BulkStatus[] = ['draft', 'approved', 'deprecated'];

/** Most tags a test case holds, and the longest tag (openapi.yaml, `Tags`). */
export const MAX_TAGS = 20;
export const MAX_TAG_LENGTH = 40;

/** The input that saves `tc` as it is: ids and computed fields are left out, the assignments keep their targets. */
export function inputOf(tc: TestCase): TestCaseInput {
  return {
    name: tc.name,
    ...(tc.description !== undefined ? { description: tc.description } : {}),
    ...(tc.preconditions !== undefined ? { preconditions: tc.preconditions } : {}),
    ...(tc.priority ? { priority: tc.priority } : {}),
    ...(tc.status ? { status: tc.status } : {}),
    tags: tc.tags ?? [],
    ...(tc.implementationUrl ? { implementationUrl: tc.implementationUrl } : {}),
    ...(tc.backlogUrl ? { backlogUrl: tc.backlogUrl } : {}),
    steps: tc.steps.map(s => ({ action: s.action, expected: s.expected, ...(s.data ? { data: s.data } : {}) })),
    assignments: tc.assignments.map(({ testCaseId: _id, ...a }) => a),
    ...(tc.threatIds ? { threatIds: tc.threatIds } : {}),
    ...(tc.dataTable ? { dataTable: tc.dataTable } : {}),
  };
}

export function withStatus(tc: TestCase, status: BulkStatus): TestCaseInput | null {
  return (tc.status ?? 'draft') === status ? null : { ...inputOf(tc), status };
}

/** Adds a tag unless the test case has it (any case) or is full. */
export function withTag(tc: TestCase, tag: string): TestCaseInput | null {
  const tags = tc.tags ?? [];
  if (tags.some(t => t.toLowerCase() === tag.toLowerCase()) || tags.length >= MAX_TAGS) return null;
  return { ...inputOf(tc), tags: [...tags, tag] };
}

/** Removes a tag (any case); null when the test case does not have it. */
export function withoutTag(tc: TestCase, tag: string): TestCaseInput | null {
  const tags = tc.tags ?? [];
  const kept = tags.filter(t => t.toLowerCase() !== tag.toLowerCase());
  return kept.length === tags.length ? null : { ...inputOf(tc), tags: kept };
}
