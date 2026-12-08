import axe from 'axe-core';

/**
 * Runs axe on a rendered element and returns the violations as readable lines (empty when clean). jsdom has no layout,
 * so the colour contrast and region rules cannot run; they stay with the manual pass (docs/guides/accessibility-audit.md).
 */
export async function axeViolations(root: HTMLElement): Promise<string[]> {
  const result = await axe.run(root, {
    rules: { 'color-contrast': { enabled: false }, region: { enabled: false } },
  });
  return result.violations.map(v => `${v.id}: ${v.help} (${v.nodes.map(n => n.target.join(' ')).join(', ')})`);
}
