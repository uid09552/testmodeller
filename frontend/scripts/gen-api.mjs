// Generates TypeScript types from the OpenAPI contracts (ADR 0035).
//   node scripts/gen-api.mjs          writes src/core/api/generated/*.ts
//   node scripts/gen-api.mjs --check  regenerates to a temp dir and fails on a diff
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const spec = resolve(root, '..', 'docs', 'specification');
const outDir = join(root, 'src', 'core', 'api', 'generated');
const targets = [
  ['openapi.yaml', 'openapi.ts'],
  ['openapi-dr.yaml', 'openapi-dr.ts'],
];
const bin = join(root, 'node_modules', 'openapi-typescript', 'bin', 'cli.js');

// openapi.yaml line "payload: ... description: Shape matches ..." is not valid YAML (a plain flow scalar
// containing backticks, braces and a colon), so the parser rejects it. The contract is read-only for
// this tool, so the generator reads a quoted copy. Drop this list when the spec is fixed.
const FIXES = [
  ['description: Shape matches the target entity input', 'description: "Shape matches the target entity input'],
  ["of the proposal's model) }", "of the proposal's model)\" }"],
];
function readable(name, tmp) {
  let text = readFileSync(join(spec, name), 'utf8');
  for (const [from, to] of FIXES) if (text.includes(from)) text = text.replace(from, to);
  const file = join(tmp, name);
  writeFileSync(file, text);
  return file;
}
const check = process.argv.includes('--check');
const dir = check ? mkdtempSync(join(tmpdir(), 'gen-api-')) : outDir;
mkdirSync(dir, { recursive: true });
const tmp = mkdtempSync(join(tmpdir(), 'gen-api-src-'));

for (const [src, dst] of targets) {
  execFileSync(process.execPath, [bin, readable(src, tmp), '--default-non-nullable', 'false', '--empty-objects-unknown', '-o', join(dir, dst)], { stdio: 'inherit' });
}
rmSync(tmp, { recursive: true, force: true });
if (check) {
  let stale = false;
  for (const [, dst] of targets) {
    if (readFileSync(join(dir, dst), 'utf8') !== readFileSync(join(outDir, dst), 'utf8')) {
      console.error(`${dst} is out of date with docs/specification. Run: npm run gen:api`);
      stale = true;
    }
  }
  rmSync(dir, { recursive: true, force: true });
  process.exit(stale ? 1 : 0);
}
