import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
export const CATALOGUE_PATH = 'docs/policy-test-inputs.md';
export const POLICY_TEST_DIRECTORIES = Object.freeze([
  'scripts/ci/tests',
  'scripts/release/tests',
  'scripts/quality/tests',
]);
export const ALWAYS = 'always';
export const TOOLS_ONLY = 'tools';

export function listPolicyTests(root = ROOT) {
  return POLICY_TEST_DIRECTORIES.flatMap((directory) =>
    readdirSync(join(root, directory))
      .filter((name) => name.endsWith('.test.mjs'))
      .map((name) => `${directory}/${name}`),
  ).sort();
}

/**
 * Parse the reviewed table. `always` marks a repository-wide test. `tools` marks a test whose
 * inputs all sit in trees that already force a complete run. Other rows list exact files or `dir/**`.
 */
export function parseCatalogue(source) {
  const catalogue = new Map();
  for (const line of source.split('\n')) {
    if (!line.startsWith('| `')) continue;
    const cells = line.split('|').map((cell) => cell.trim());
    const test = /^`([^`]+\.test\.mjs)`$/.exec(cells[1] ?? '')?.[1];
    const inputs = [...(cells[2] ?? '').matchAll(/`([^`]+)`/g)].map((match) => match[1]);
    if (cells.length !== 4 || !test || !inputs.length || catalogue.has(test))
      throw new Error(`Invalid policy test input row: ${line}`);
    if (inputs.length > 1 && (inputs.includes(ALWAYS) || inputs.includes(TOOLS_ONLY)))
      throw new Error(`Policy test keywords cannot be combined with paths: ${line}`);
    if (inputs.some((input) => input.replace(/\/\*\*$/, '').includes('*') || input.startsWith('/')))
      throw new Error(`Policy test inputs must be files or directory/**: ${line}`);
    catalogue.set(test, inputs);
  }
  if (!catalogue.size) throw new Error('The policy test input catalogue is empty');
  return catalogue;
}

export function loadCatalogue(root = ROOT) {
  return parseCatalogue(readFileSync(join(root, CATALOGUE_PATH), 'utf8'));
}

/** A directory input covers additions, deletions, renames and every descendant. */
export function inputMatches(input, path) {
  return input.endsWith('/**') ? path.startsWith(input.slice(0, -2)) : path === input;
}

/** Keep repository-wide and undeclared tests, then add each test that reads a changed path. */
export function selectPolicyTests(tests, catalogue, paths) {
  const selected = { always: [], affected: [], unaffected: [] };
  for (const test of tests) {
    const inputs = catalogue.get(test);
    if (!inputs || inputs[0] === ALWAYS) selected.always.push(test);
    else if (paths.some((path) => inputs.some((input) => inputMatches(input, path))))
      selected.affected.push(test);
    else selected.unaffected.push(test);
  }
  return selected;
}
