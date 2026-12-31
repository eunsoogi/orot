import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import fixedShards from '../jest/fixed-mobile-shards.cjs';
import {
  countDispositions,
  MOBILE_SHARD_COUNT,
  PLAN_SCHEMA_VERSION,
  selectedPlanProblems,
  selectedRunProblems,
} from './mobile-selection-plan.mjs';

export const MOBILE_LANES = Array.from({ length: MOBILE_SHARD_COUNT }, (_, i) => `mobile-${i + 1}`);

/** Require the shard numbers that the planner handed to the matrix: all of them unless tests were selected. */
export function requirePlannedShards(mode, json) {
  const shards = JSON.parse(json);
  const all = MOBILE_LANES.map((_, i) => i + 1);
  const known = all.filter((shard) => Array.isArray(shards) && shards.includes(shard));
  if (!known.length || !isDeepStrictEqual(shards, known))
    throw new Error(`invalid mobile shards: ${json}`);
  if (mode !== 'selected' && (mode !== 'full' || known.length !== all.length))
    throw new Error(`incomplete mobile shards for mode ${mode || 'none'}: ${json}`);
}

const sha = (value) => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value);
const positive = (value) =>
  typeof value === 'string' && /^[1-9][0-9]*$/.test(value) && Number.isSafeInteger(Number(value));
const digest = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const runPaths = (plan) =>
  Object.keys(plan.tests)
    .filter((file) => plan.tests[file]?.action === 'run')
    .sort();

function selectedPlanError(plan, revision, tests) {
  if (
    plan?.schemaVersion !== PLAN_SCHEMA_VERSION ||
    plan.mode !== 'selected' ||
    !plan.tests ||
    Array.isArray(plan.tests) ||
    typeof plan.tests !== 'object'
  )
    return 'the selected plan is missing or invalid';
  if (!sha(revision) || plan.revision !== revision) return 'the plan belongs to another revision';
  const inventory = Object.keys(plan.tests).sort();
  if (tests && !isDeepStrictEqual([...tests].sort(), inventory))
    return 'the plan does not cover the current inventory';
  for (const file of inventory) {
    const disposition = plan.tests[file];
    if (
      !file.startsWith('apps/mobile/') ||
      !disposition ||
      !['run', 'skip'].includes(disposition.action)
    )
      return `invalid disposition: ${file}`;
  }
  if (!isDeepStrictEqual(plan.counts, countDispositions(plan)))
    return 'the plan counts do not match its dispositions';
  // Eligibility is still decided by the existing selector. This check
  // requires a disposition for every test before any distribution or execution.
  return selectedPlanProblems({ plan, tests: inventory, revision })[0] ?? null;
}

/** Fixed long files keep their full-suite lane; distribute all other selected files by count,
 * with lexical path order and lane order as deterministic tie breaks. No file is dropped. */
export function createSelectedDispatch(plan, { revision, runId, attempt }) {
  const error = selectedPlanError(plan, revision);
  if (error) throw new Error(error);
  if (!positive(runId) || !positive(attempt)) throw new Error('invalid selected run identity');
  const selected = runPaths(plan);
  if (!selected.length) throw new Error('no selected tests');
  const lanes = Object.fromEntries(MOBILE_LANES.map((lane) => [lane, []]));
  const remaining = [];
  for (const path of selected) {
    const relative = path.slice('apps/mobile/'.length);
    const lane = Object.hasOwn(fixedShards, relative) && MOBILE_LANES[fixedShards[relative] - 1];
    if (lane) lanes[lane].push(path);
    else remaining.push(path);
  }
  for (const path of remaining) {
    const lane = MOBILE_LANES.reduce((least, candidate) =>
      lanes[candidate].length < lanes[least].length ? candidate : least,
    );
    lanes[lane].push(path);
  }
  return { runId, planAttempt: attempt, lanes };
}

/** A failed-only retry must consume the unchanged plan, possibly created on an earlier attempt. */
export function selectedLaneTests(input, lane) {
  const { plan, revision, runId, attempt, tests } = input;
  const error = selectedPlanError(plan, revision, tests);
  if (error) throw new Error(error);
  const dispatch = plan.dispatch;
  if (
    !positive(attempt) ||
    !positive(dispatch?.planAttempt) ||
    Number(dispatch.planAttempt) > Number(attempt)
  )
    throw new Error('invalid selected plan attempt');
  const expected = createSelectedDispatch(plan, { revision, runId, attempt: dispatch.planAttempt });
  if (!isDeepStrictEqual(expected, dispatch))
    throw new Error('selected dispatch differs from the plan');
  if (!MOBILE_LANES.includes(lane)) throw new Error('unknown selected lane');
  if (!expected.lanes[lane].length) throw new Error('selected lane has no selected tests');
  return expected.lanes[lane];
}

/** The receipt binds the exact plan and sanitized result to the producing lane and attempt. */
export function selectedLaneReceipt(input, lane, results) {
  selectedLaneTests(input, lane);
  const { plan, revision, runId, attempt } = input;
  return {
    revision,
    runId,
    planAttempt: plan.dispatch.planAttempt,
    lane,
    attempt,
    planDigest: digest(plan),
    resultDigest: digest(results),
  };
}

function artifactProblem(input, artifact) {
  const { receipt, results, name } = artifact ?? {};
  const { lane, attempt } = receipt ?? {};
  if (!positive(attempt) || Number(attempt) > Number(input.attempt))
    return 'invalid selected result attempt';
  const own = { ...input, attempt };
  if (
    !results ||
    !isDeepStrictEqual(receipt, selectedLaneReceipt(own, lane, results)) ||
    name !== `ci-unit-component-${lane}-${input.runId}-${attempt}`
  )
    return 'selected result identity does not match its plan and artifact';
  const expected = selectedLaneTests(own, lane).sort();
  // The sanitizer retains the pre-deduplication suite count. Together with the exact path
  // comparison it detects dropped, extra, repeated and misrouted suites even at equal totals.
  if (
    results.complete !== true ||
    !Array.isArray(results.passedTests) ||
    !Array.isArray(results.failedTests) ||
    results.failedTests.length !== 0 ||
    results.totalSuites !== expected.length ||
    !isDeepStrictEqual([...results.passedTests].sort(), expected)
  )
    return `incomplete or unexpected selected result: ${lane}`;
  return null;
}

/** The aggregate receives exactly the successful job output names, never a wildcard of attempts. */
export function selectedDispatchProblems(input) {
  try {
    const { plan, artifacts, revision, tests } = input;
    const expected = createSelectedDispatch(plan, {
      revision,
      runId: input.runId,
      attempt: plan.dispatch?.planAttempt,
    });
    if (!isDeepStrictEqual(expected, plan.dispatch))
      return ['selected dispatch differs from the plan'];
    const active = MOBILE_LANES.filter((lane) => expected.lanes[lane].length);
    const observed = new Set();
    const passedTests = [];
    for (const artifact of artifacts) {
      const lane = artifact?.receipt?.lane;
      if (!active.includes(lane) || observed.has(lane))
        return ['unexpected or duplicate selected lane result'];
      const problem = artifactProblem(input, artifact);
      if (problem) return [problem];
      observed.add(lane);
      passedTests.push(...artifact.results.passedTests);
    }
    if (observed.size !== active.length) return ['selected lane results are missing'];
    return selectedRunProblems({
      plan,
      tests,
      revision,
      results: { complete: true, passedTests, failedTests: [] },
    });
  } catch (error) {
    return [error.message];
  }
}

/** Only a real full-mode run with every current suite exactly once can qualify a shadow comparison.
 * Failed suites still count as observed: the shadow selector must be compared against real misses. */
export function fullCoverageComplete(mode, tests, shards, shardCount = MOBILE_SHARD_COUNT) {
  if (mode !== 'full' || shards.length !== shardCount) return false;
  const observed = [];
  for (const shard of shards) {
    if (
      shard?.complete !== true ||
      !Array.isArray(shard.passedTests) ||
      !Array.isArray(shard.failedTests)
    )
      return false;
    const paths = [...shard.passedTests, ...shard.failedTests];
    if (!paths.length || paths.length !== shard.totalSuites) return false;
    observed.push(...paths);
  }
  return isDeepStrictEqual(observed.sort(), [...tests].sort());
}
