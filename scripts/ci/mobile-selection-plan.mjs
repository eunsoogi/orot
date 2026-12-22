import { createRequire } from 'node:module';
import { isMobileTestPath } from './mobile-direct-reader-inventory.mjs';
import { computeShadowSelection } from './mobile-shadow-selector.mjs';
import { isAttributedSource } from './mobile-selection-inputs.mjs';

const { isTrackedSourcePath } = createRequire(import.meta.url)('../jest/test-map-support.cjs');

export const PLAN_SCHEMA_VERSION = 1;
// A selected run replaces three shards with one job, so it may hold one shard's share of the suite.
const MAX_SELECTED_FRACTION = 1 / 3;

/** Repository variable that restores the complete suite without a code change. */
export function fullRunForced(value) {
  return !['', 'false'].includes(
    String(value ?? '')
      .trim()
      .toLowerCase(),
  );
}

/** Explain why this event must run every mobile test before any evidence is considered. */
export function completeRunReason({ eventName, payload, runAttempt, force }) {
  // Main, daily, manual and release runs are the complete evidence that selection relies on.
  if (eventName !== 'pull_request') return `complete-${eventName || 'unknown'}-validation`;
  if (fullRunForced(force)) return 'forced';
  if (String(runAttempt) !== '1') return 'repeated-run';
  const pull = payload?.pull_request;
  const repository = payload?.repository?.full_name;
  if (!repository || pull?.head?.repo?.full_name !== repository || pull.head.repo.fork !== false)
    return 'untrusted-head-repository';
  if (
    pull.base?.repo?.full_name !== repository ||
    pull.base.ref !== payload.repository.default_branch
  )
    return 'base-is-not-default-branch';
  return null;
}

/** Accept only edits whose effect the per-test map can show; name the first path that it cannot. */
export function unmappableChange(diffEntries) {
  if (!Array.isArray(diffEntries)) return 'comparison-unavailable';
  if (!diffEntries.length) return 'no-changed-paths';
  for (const entry of diffEntries) {
    const paths = [entry.oldPath, entry.newPath];
    if (paths.every((path) => path.startsWith('docs/') || /^[^/]+\.md$/.test(path))) continue;
    if (paths.every(isMobileTestPath)) continue;
    // Added, deleted and renamed modules can change what an untouched import resolves to.
    const mapped =
      entry.status === 'modified' &&
      !entry.isBinary &&
      paths.every((path) => isAttributedSource(path) && isTrackedSourcePath(path));
    if (!mapped) return `unmappable-change:${entry.newPath || entry.oldPath}`;
  }
  return null;
}

/**
 * Predict the affected tests from a trusted map. `comparisons` holds the exact change since the map
 * and, on a pull request, the comparison that the qualifying pilot recorded; both must agree to
 * leave a test out.
 */
export function predictAffectedTests({
  map,
  comparisons,
  inputs,
  currentVersions,
  readFileAtRev,
  nowMs,
}) {
  const affected = new Map();
  const add = (test, reason) => affected.has(test) || affected.set(test, reason);
  const everyTest = (reason) => ({ complete: false, reason, affected });
  for (const { diffEntries, from, to } of comparisons) {
    const unmappable = unmappableChange(diffEntries);
    if (unmappable) return everyTest(unmappable);
    const selection = computeShadowSelection({
      map,
      diffEntries,
      allHeadTests: inputs.tests,
      directReaders: inputs.fileReaders,
      baseSha: from,
      headSha: to,
      currentVersions,
      readFileAtRev,
      nowMs,
    });
    if (selection.mode !== 'shadow-selected') return everyTest(selection.fallbackReasons[0]);
    for (const entry of diffEntries)
      if (inputs.tests.includes(entry.newPath)) add(entry.newPath, 'changed-test');
    for (const test of selection.selectedTests) add(test, 'affected');
  }
  for (const test of inputs.fileReaders) affected.set(test, 'direct-file-reader');
  for (const test of inputs.tests) {
    // Without recorded lines there is no evidence that a change leaves this test alone.
    if (!Object.keys(map.tests[test]?.files ?? {}).length) add(test, 'not-in-map');
  }
  return { complete: true, reason: 'affected-tests', affected };
}

/** Give every test exactly one disposition; any incomplete prediction runs the whole suite. */
export function planMobileTests({ tests, completeReason, prediction, inputs, priorPasses, reuse }) {
  const full = (reason) => ({
    mode: 'full',
    reason,
    tests: Object.fromEntries(tests.map((test) => [test, { action: 'run', reason }])),
  });
  if (!tests.length) throw new Error('no mobile tests were found');
  if (completeReason) return full(completeReason);
  if (!prediction?.complete) return full(prediction?.reason ?? 'prediction-unavailable');
  const dispositions = {};
  let runs = 0;
  for (const test of tests) {
    const reason = prediction.affected.get(test);
    const prior = reuse && reason === 'affected' ? reusablePass(test, inputs, priorPasses) : null;
    if (reason && !prior) runs += 1;
    dispositions[test] = prior
      ? { action: 'reuse', reason: 'identical-inputs', ...prior }
      : reason
        ? { action: 'run', reason }
        : { action: 'skip', reason: 'not-affected' };
  }
  if (!runs) return full('no-selected-tests');
  if (runs > tests.length * MAX_SELECTED_FRACTION) return full('selection-exceeds-one-job');
  return { mode: 'selected', reason: prediction.reason, tests: dispositions };
}

/** Find a trusted earlier pass of this pull request whose complete inputs are identical. */
export function reusablePass(test, inputs, priorPasses) {
  const digest = inputs?.digests?.[test];
  if (!digest || inputs.alwaysRun[test]) return null;
  const prior = (priorPasses ?? []).find((evidence) => evidence.passed[test] === digest);
  return prior ? { runId: prior.runId, headSha: prior.headSha } : null;
}

export function countDispositions(plan) {
  const counts = { run: 0, reuse: 0, skip: 0 };
  for (const { action } of Object.values(plan.tests)) counts[action] += 1;
  return counts;
}

/**
 * Check a selected run against the results it actually produced. Every current test needs a known
 * disposition and every planned test a pass, so a stale plan or a lost result cannot look green.
 */
export function selectedRunProblems({ plan, tests, results, revision }) {
  if (plan?.schemaVersion !== PLAN_SCHEMA_VERSION || plan.mode !== 'selected')
    return ['the selected-test plan is missing or invalid'];
  const problems = [];
  if (!revision || plan.revision !== revision)
    problems.push('the plan belongs to another revision');
  if (results?.complete !== true) problems.push('the selected test results are incomplete');
  const passed = new Set(results?.passedTests);
  const current = new Set(tests);
  for (const test of results?.failedTests ?? []) problems.push(`failed: ${test}`);
  for (const test of Object.keys(plan.tests))
    if (!current.has(test)) problems.push(`unknown: ${test}`);
  for (const test of tests) {
    const disposition = plan.tests[test];
    const known =
      (disposition?.action === 'run' && passed.has(test)) ||
      (disposition?.action === 'skip' && disposition.reason === 'not-affected') ||
      (disposition?.action === 'reuse' && disposition.runId > 0 && Boolean(disposition.headSha));
    if (!known) problems.push(`no result: ${test}`);
  }
  return problems;
}
