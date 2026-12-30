import { fullChecksForced } from './check-scope.mjs';
import { computeShadowSelection } from './mobile-shadow-selector.mjs';

export const PLAN_SCHEMA_VERSION = 1;
/** Every complete run splits the suite into this many jobs; fewer results are never complete. */
export const MOBILE_SHARD_COUNT = 5;
// A selected run replaces all shards with one job, so it may hold one shard's share of the suite.
const MAX_SELECTED_FRACTION = 1 / MOBILE_SHARD_COUNT;

/** Explain why this event must run every mobile test before any evidence is considered. */
export function completeRunReason({ eventName, payload, runAttempt, force }) {
  // Main, daily, manual and release runs are the complete evidence that selection relies on.
  if (eventName !== 'pull_request') return `complete-${eventName || 'unknown'}-validation`;
  if (fullChecksForced(force)) return 'forced';
  if (String(runAttempt) !== '1') return 'repeated-run';
  const pull = payload?.pull_request;
  const repository = payload?.repository?.full_name;
  if (!repository || pull?.head?.repo?.full_name !== repository || pull.head.repo.fork !== false)
    return 'untrusted-head-repository';
  if (pull.base?.repo?.full_name !== repository) return 'untrusted-base-repository';
  return null;
}

/**
 * Predict the affected tests with the qualified selector, over the same exact change that its
 * comparisons describe: from the map's own revision to the tested one.
 */
export function predictAffectedTests({ map, inputs, diffEntries, revision, ...context }) {
  const affected = new Map();
  const add = (test, reason) => affected.has(test) || affected.set(test, reason);
  const selection = computeShadowSelection({
    ...context,
    map,
    diffEntries,
    allHeadTests: inputs.tests,
    directReaders: inputs.fileReaders,
    baseSha: map.commitSha,
    headSha: revision,
  });
  if (selection.mode !== 'shadow-selected')
    return { complete: false, reason: selection.fallbackReasons[0], affected };
  // Only a test whose recorded lines changed may reuse a pass, so every other reason comes first.
  const present = new Set(inputs.tests);
  for (const test of inputs.fileReaders) add(test, 'direct-file-reader');
  for (const { newPath } of diffEntries) if (present.has(newPath)) add(newPath, 'changed-test');
  for (const test of inputs.tests)
    if (!Object.keys(map.tests[test]?.files ?? {}).length) add(test, 'no-recorded-lines');
  for (const test of selection.selectedTests) add(test, 'affected');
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

/** Verify the disposition ledger independent of whether any selected suite has run. */
export function selectedPlanProblems({ plan, tests, revision }) {
  if (
    plan?.schemaVersion !== PLAN_SCHEMA_VERSION ||
    plan.mode !== 'selected' ||
    !plan.tests ||
    typeof plan.tests !== 'object' ||
    Array.isArray(plan.tests)
  )
    return ['the selected-test plan is missing or invalid'];
  const problems = [];
  if (!revision || plan.revision !== revision)
    problems.push('the plan belongs to another revision');
  const current = new Set(tests);
  for (const test of Object.keys(plan.tests))
    if (!current.has(test)) problems.push(`unknown: ${test}`);
  for (const test of tests) {
    const disposition = plan.tests[test];
    const known =
      disposition?.action === 'run' ||
      (disposition?.action === 'skip' && disposition.reason === 'not-affected') ||
      (disposition?.action === 'reuse' && disposition.runId > 0 && Boolean(disposition.headSha));
    if (!known) problems.push(`no disposition: ${test}`);
  }
  return problems;
}

/**
 * Check a selected run against the results it actually produced. Every current test needs a known
 * disposition and every planned test a pass, so a stale plan or a lost result cannot look green.
 */
export function selectedRunProblems({ plan, tests, results, revision }) {
  const problems = selectedPlanProblems({ plan, tests, revision });
  if (problems.length) return problems;
  if (results?.complete !== true) problems.push('the selected test results are incomplete');
  const passed = new Set(results?.passedTests);
  for (const test of results?.failedTests ?? []) problems.push(`failed: ${test}`);
  for (const test of tests)
    if (plan.tests[test].action === 'run' && !passed.has(test)) problems.push(`no result: ${test}`);
  return problems;
}
