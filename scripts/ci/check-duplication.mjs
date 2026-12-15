#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { detectDuplicates, sourceFormat } from './duplication-detector.mjs';
import { baselineEntries, evaluatePairs } from './duplication-policy.mjs';
import { decodePath, fileBytes } from './loc-file-policy.mjs';
import { assertNoSymbolicPath } from './runtime-test-workspace.mjs';

const baselinePath = 'docs/duplication-baseline.md';
const git = (...args) => execFileSync('git', args, { maxBuffer: 32 * 1024 * 1024 });
const paths = (...args) =>
  decodePath(git(...args))
    .split('\0')
    .filter(Boolean);

function policyAt(ref) {
  const priorFiles = paths(
    'ls-tree',
    '--name-only',
    '-z',
    ref,
    '--',
    baselinePath,
    'scripts/ci/duplication-policy.mjs',
  );
  // Missing after rollout means no allowances, never a second bootstrap.
  if (!priorFiles.includes(baselinePath)) return priorFiles.length ? [] : undefined;
  return baselineEntries(git('show', `${ref}:${baselinePath}`).toString('utf8'));
}

function comparison(args) {
  const all = args.length === 1 && args[0] === '--all';
  const base = args.length === 2 && args[0] === '--base' ? args[1] : undefined;
  if (!all && (!base || !/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(base)))
    throw new Error('Usage: node scripts/ci/check-duplication.mjs --base <commit> | --all');

  const untracked = paths('ls-files', '--others', '--exclude-standard', '-z');
  const ref = git('rev-parse', '--verify', `${base ?? 'HEAD'}^{commit}`)
    .toString()
    .trim();
  git('merge-base', '--is-ancestor', ref, 'HEAD');
  const changes = (...refs) =>
    paths('diff', '--name-only', '--no-renames', '--diff-filter=ACMRT', '-z', ...refs, '--');
  let changed = new Set([...changes(ref), ...untracked]);
  const files = [...new Set([...paths('ls-files', '-z'), ...untracked])].sort();
  let previous = policyAt(ref);
  // Audit local list edits against HEAD. If the list itself is clean, also
  // check the last committed change against its parent in manual runs.
  if (all && !changed.has(baselinePath)) {
    const [, parent] = git('rev-list', '--parents', '-1', 'HEAD').toString().trim().split(' ');
    if (parent) {
      previous = policyAt(parent);
      // Only the actual rollout commit may seed its own list. Local source
      // edits after rollout are checked against it, not attributed to it.
      if (!previous) changed = new Set(changes(parent, 'HEAD'));
    }
  }
  return { all, base, changed, files, previous };
}

// Enumerate Git paths once for the detector and marker policy. Skipping short
// files or looking only at the diff would miss malformed markers or originals.
function* sourceFiles(root, files, config) {
  for (const path of files) {
    const format = sourceFormat(path, config);
    if (!format) continue;
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (!stat) continue; // Unstaged deletion still present in the index.
    assertNoSymbolicPath(root, path);
    if (!stat.isFile()) throw new Error(`Expected a regular source file: ${path}`);
    yield { path, format, content: fileBytes(root, path).toString('utf8') };
  }
}

function main() {
  const root = git('rev-parse', '--show-toplevel').toString().trim();
  process.chdir(root);
  const { all, base, changed, files, previous } = comparison(process.argv.slice(2));
  assertNoSymbolicPath(root, '.jscpd.json');
  const config = JSON.parse(readFileSync('.jscpd.json', 'utf8'));
  for (const pattern of [...config.ignore, ...config.productIgnore]) {
    if (!config.ignoreReasons[pattern]?.trim())
      throw new Error(`Missing exclusion reason: ${pattern}`);
  }
  const failures = [];
  let baseline = [];
  if (lstatSync(baselinePath, { throwIfNoEntry: false })) {
    assertNoSymbolicPath(root, baselinePath);
    const source = readFileSync(baselinePath, 'utf8');
    try {
      baseline = baselineEntries(source);
    } catch (error) {
      // A malformed list grants no allowances. Still publish the source ranges.
      failures.push(error.message);
    }
  }
  const report = detectDuplicates(sourceFiles(root, files, config), config);
  const { duplicates, problems } = report;
  const scope = evaluatePairs({ duplicates, changed, all, baseline, previous });
  failures.push(...problems, ...scope.problems);

  // Publish diagnostics before setting failure, including both ends of new pairs.
  const output = resolve(process.env.DUPLICATION_OUTPUT ?? 'artifacts/duplication');
  mkdirSync(output, { recursive: true });
  const save = (name, data) =>
    writeFileSync(resolve(output, name), JSON.stringify(data, null, 2) + '\n');
  save('jscpd-report.json', report);
  save('scope.json', { base, locations: scope.locations, problems: failures });
  console.log(
    `Duplication report: ${scope.locations.length} in-scope clone pairs, ${duplicates.length} total.`,
  );
  for (const failure of failures) console.error(failure);
  if (failures.length) process.exitCode = 1;
}

try {
  main();
} catch (error) {
  console.error(`Duplication check failed: ${error.message}`);
  process.exitCode = 1;
}
