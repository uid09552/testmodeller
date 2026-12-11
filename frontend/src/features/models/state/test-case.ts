/** A state's Gherkin test cases: the type, result labels, safe links and Gherkin text. */
import type { ResultStatus } from '../../../core/api/api.types';


export type TestCategory = 'unit' | 'integration' | 'feature';
export type TestPolarity = 'positive' | 'negative';

export const TEST_CATEGORIES: TestCategory[] = ['unit', 'integration', 'feature'];
export const TEST_POLARITIES: TestPolarity[] = ['positive', 'negative'];

/**
 * A Gherkin test case attached to a specific state.
 * `given`/`when`/`then` may each hold several lines; extra lines render and
 * export as `And` steps.
 */
export interface StateTest {
  /** Internal key. */
  id: string;
  /**
   * Stable per-model sequence number. The displayed id is derived as
   * `<ModelName>_<seq>` so renaming the model re-labels every test
   * consistently while the number itself never changes or gets reused.
   */
  seq: number;
  name: string;
  category: TestCategory;
  polarity: TestPolarity;
  given: string;
  when: string;
  then: string;
  /** Optional link to the implementing code / automated test. */
  implementationUrl?: string;
  /** Optional link to the backlog item this covers. */
  backlogUrl?: string;
  /** Values for `<column>` placeholders in the steps; expanded into one test per row (ADR 0076). */
  dataTable?: { columns: string[]; rows: string[][] };
  /** Latest imported result; read-only, never saved from the editor. */
  lastResult?: LastResult;
  /** Threats of the project's threat model it covers (ADR 0016); absent keeps the stored links. */
  threatIds?: string[];
  /** Variable values per step of a generated test case; kept while the step count is unchanged (ADR 0023). */
  stepData?: (Record<string, string | number | boolean> | undefined)[];
  /**
   * Where the stored test case is assigned in this model, read-only: the
   * states and transitions it walks, with step numbers when it has them.
   */
  path?: PathStep[];
}

/** One assignment of a test case, for highlighting its path. */
export interface PathStep { targetId: string; kind: 'state' | 'transition'; stepOrder?: number }

/** A highlighted test path: element id -> its step numbers (empty when unnumbered). */
export interface PathHighlight { testId: string; name: string; steps: Map<string, number[]>; count: number }

/** What the editor keeps of a test case's latest imported result. */
export interface LastResult {
  status: ResultStatus;
  executedAt: string;
  message?: string;
}

/** Symbol plus word, so a result never relies on colour alone. */
export function resultLabel(status: ResultStatus): string {
  switch (status) {
    case 'passed':  return '✓ Passed';
    case 'failed':  return '✗ Failed';
    case 'error':   return '⚠ Error';
    case 'skipped': return '– Skipped';
  }
}

/** Failed and error both mean the behaviour is not shown to work. */
export function isFailing(r: LastResult | undefined): boolean {
  return r?.status === 'failed' || r?.status === 'error';
}

/**
 * Normalise a user-supplied link for rendering as an `href`.
 *
 * Returns null unless the URL parses and uses http(s). These values are typed
 * by users and rendered as clickable links, so schemes like `javascript:` must
 * never reach the DOM — Angular would sanitise most of it, but rejecting here
 * keeps the stored value and the rendered link honest.
 */
export function safeExternalUrl(raw: string | undefined | null): string | null {
  const v = raw?.trim();
  if (!v) return null;
  try {
    const u = new URL(v);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null;
  } catch {
    return null;
  }
}

/** Short label for a link, e.g. "github.com/…/login.spec.ts". */
export function linkLabel(raw: string | undefined | null): string {
  const safe = safeExternalUrl(raw);
  if (!safe) return '';
  const u = new URL(safe);
  const tail = u.pathname.split('/').filter(Boolean).pop();
  return tail ? `${u.hostname}/…/${tail}` : u.hostname;
}

/** Model name -> id prefix, e.g. "Login Flow" -> "LoginFlow". */
export function testRefPrefix(modelName: string): string {
  const cleaned = modelName.replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  if (!cleaned) return 'Model';
  return cleaned.split(/\s+/).map(w => w[0].toUpperCase() + w.slice(1)).join('');
}

/** Render one Gherkin clause, with continuation lines as `And`. */
export function gherkinClause(keyword: string, body: string, indent = '    '): string[] {
  const lines = body.split('\n').map(l => l.trim()).filter(Boolean);
  return lines.map((l, i) => `${indent}${i === 0 ? keyword : 'And'} ${l}`);
}

/** Full Gherkin text for one test case. */
export function testToGherkin(test: StateTest, ref?: string): string {
  const tags = `  @${test.category} @${test.polarity}`
    + (ref ? ` @id:${ref}` : '');
  const body = [
    ...gherkinClause('Given', test.given),
    ...gherkinClause('When',  test.when),
    ...gherkinClause('Then',  test.then),
  ];
  return [tags, `  Scenario: ${test.name}`, ...body].join('\n');
}
