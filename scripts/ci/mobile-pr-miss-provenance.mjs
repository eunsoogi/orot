import { isDeepStrictEqual } from 'node:util';
import { MOBILE_SHARD_COUNT, PLAN_SCHEMA_VERSION } from './mobile-selection-plan.mjs';
import { fullCoverageComplete } from './mobile-selected-dispatch.mjs';
import {
  compareShadowWithAuthoritative,
  mergeAuthoritativeShardResults,
} from './mobile-shadow-compare.mjs';
import {
  archivedPrPlanTests,
  checkedPrMerge,
  createPrAttemptArtifacts,
  readPrAttemptShards as readShards,
  invalidPrComparison as invalid,
} from './mobile-pr-attempt-artifacts.mjs';

const SHA = /^[0-9a-f]{40}$/;
const SELECTOR = /^[0-9a-f]{64}$/;
const WORKFLOW = '.github/workflows/unit-test.yml';
const same = (left, right) => isDeepStrictEqual(left, right);

export function trustPrEvidenceRun(run, repository) {
  // A fork or another repository cannot grant or revoke this repository's qualification.
  if (
    run?.head_repository?.fork === true ||
    (typeof run?.head_repository?.full_name === 'string' &&
      run.head_repository.full_name !== repository)
  )
    return false;
  if (
    run.event !== 'pull_request' ||
    run.path !== WORKFLOW ||
    run.repository?.full_name !== repository ||
    run.head_repository?.fork !== false ||
    !Number.isSafeInteger(run.repository?.id) ||
    run.repository.id <= 0 ||
    run.repository.id !== run.head_repository.id ||
    !SHA.test(run.head_sha) ||
    !Number.isSafeInteger(run.run_attempt) ||
    run.run_attempt < 1 ||
    typeof run.head_branch !== 'string' ||
    !run.head_branch
  )
    invalid('run identity');
  return true;
}

export function checkedPrAttempt(attempt, run, number) {
  if (
    attempt?.id !== run.id ||
    attempt.head_sha !== run.head_sha ||
    attempt.run_attempt !== number ||
    attempt.event !== run.event ||
    attempt.path !== run.path ||
    attempt.repository?.id !== run.repository.id ||
    attempt.head_repository?.id !== run.head_repository.id ||
    !Number.isFinite(Date.parse(attempt.updated_at ?? ''))
  )
    invalid('attempt identity');
  return attempt;
}

const sameRepoPull = (pull, run) =>
  Number.isSafeInteger(pull?.number) &&
  pull.number > 0 &&
  Number.isSafeInteger(run?.repository?.id) &&
  run.repository.id > 0 &&
  pull.head?.repo?.id === run.repository.id &&
  pull.base?.repo?.id === run.repository.id;

/** GitHub clears pull_requests on closed/merged runs, and populated entries can carry
 * mutable current SHAs. Bind PR number and repositories here (falling back to the
 * pull endpoint only when pull_requests is empty), while checkedPrMerge binds the
 * immutable SHA pair. */
async function matchingPull(run, report, readPull) {
  if (
    !Array.isArray(run.pull_requests) ||
    !Number.isSafeInteger(report.prNumber) ||
    report.prNumber <= 0 ||
    !SHA.test(report.baseSha) ||
    report.headSha !== run.head_sha
  )
    invalid('pull identity');
  const pull = run.pull_requests.length
    ? run.pull_requests.find(({ number }) => number === report.prNumber)
    : await readPull(report.prNumber);
  if (!pull || pull.number !== report.prNumber || !sameRepoPull(pull, run))
    invalid('pull identity');
  return pull;
}

function checkedPlan(plan, shadow, report) {
  if (
    plan?.schemaVersion !== PLAN_SCHEMA_VERSION ||
    !['full', 'selected'].includes(plan.mode) ||
    !SHA.test(plan.revision) ||
    plan.revision !== shadow.diffHeadSha ||
    shadow.baseSha !== report.baseSha ||
    shadow.headSha !== report.headSha ||
    shadow.selectorVersion !== report.selectorVersion ||
    shadow.schemaVersion !== 1 ||
    shadow.mode !== report.mode ||
    !['shadow-selected', 'full-fallback'].includes(shadow.mode) ||
    shadow.mapCommitSha !== report.mapCommitSha ||
    (shadow.mode === 'shadow-selected' &&
      (!SHA.test(shadow.mapCommitSha) || shadow.diffBaseSha !== shadow.mapCommitSha)) ||
    shadow.fullTestingRequired !== true ||
    report.fullTestingRequired !== true ||
    shadow.complete !== true ||
    shadow.totalTests !== report.totalTests ||
    shadow.selectedCount !== report.selectedCount ||
    !Array.isArray(shadow.selectedTests) ||
    !plan.tests ||
    typeof plan.tests !== 'object'
  )
    invalid('plan identity');
  const tests = archivedPrPlanTests(plan);
  const inventory = new Set(tests);
  if (
    tests.length !== report.totalTests ||
    new Set(shadow.selectedTests).size !== shadow.selectedTests.length ||
    shadow.selectedTests.length !== report.selectedCount ||
    (shadow.mode === 'full-fallback' && shadow.selectedTests.length !== tests.length) ||
    shadow.selectedTests.some((test) => !inventory.has(test))
  )
    invalid('full test inventory');
  return tests;
}

const shadowJob = (job) => /\/ Mobile shadow selection pilot$/.test(job.name);
const mobileJob = (job) => /^mobile_shard_[1-5] \/ /.test(job.name);
const succeededShadow = (job) => shadowJob(job) && job.conclusion === 'success';
const settledMobile = (job) => mobileJob(job) && ['success', 'failure'].includes(job.conclusion);
export function createPrAttemptReader({ repository, readJson, download }) {
  const artifacts = createPrAttemptArtifacts({ repository, readJson, download });
  const { get, jobsFor, originAttempt, executedJobs, fullPlan } = artifacts;
  const pulls = new Map();
  const readPull = async (prNumber) => {
    if (pulls.has(prNumber)) return pulls.get(prNumber);
    const pull = await readJson(`repos/${repository}/pulls/${prNumber}`);
    if (pull?.number === prNumber) pulls.set(prNumber, pull);
    return pull;
  };

  return async function readAttempt(run, attempt) {
    const number = attempt.run_attempt;
    const name = `ci-mobile-shadow-pilot-${run.id}-${number}`;
    const report = await get(run, name, 'comparison.json', true);
    if (!report) {
      if (attempt.status !== 'completed') return null;
      const jobs = await jobsFor(run, number);
      const ranShadow = await executedJobs(run, number, jobs, succeededShadow);
      const mobile = await executedJobs(run, number, jobs, settledMobile);
      if (ranShadow.length || mobile.length === MOBILE_SHARD_COUNT) {
        // An actual selected plan cannot qualify even if all five lanes ran.
        const plan = await fullPlan(run, number, jobs);
        if (plan.mode !== 'selected') invalid('authoritative comparison missing');
        archivedPrPlanTests(plan);
        await checkedPrMerge(readJson, repository, plan.revision, run.head_sha);
        if (!Array.isArray(run.pull_requests)) invalid('selected-only pull identity');
        let hasPull = run.pull_requests.some((pull) => sameRepoPull(pull, run));
        if (!hasPull && !run.pull_requests.length) {
          const associated = await readJson(`repos/${repository}/commits/${run.head_sha}/pulls`);
          hasPull = Array.isArray(associated) && associated.some((pull) => sameRepoPull(pull, run));
        }
        if (!hasPull) invalid('selected-only pull identity');
      }
      return { misses: [], comparison: null };
    }
    if (
      report.schemaVersion !== 1 ||
      report.headSha !== run.head_sha ||
      !Array.isArray(report.falseNegatives)
    )
      invalid('comparison identity');
    const incomplete = report.comparisonStatus === 'incomplete' && report.qualifying === false;
    if (!incomplete && (report.comparisonStatus !== 'completed' || report.qualifying !== true))
      invalid('qualification status');
    const jobs = await jobsFor(run, number);
    const ranShadow = await executedJobs(run, number, jobs, succeededShadow);
    if (!ranShadow.length) return attempt.status === 'completed' ? invalid('comparison job') : null;
    const shadow = await get(run, name, 'selection-plan.json');
    const plan = await fullPlan(run, number, jobs);
    // Incomplete reports intentionally omit these fields; the archived shadow plan
    // and tested revision must positively establish them instead.
    const identity = incomplete ? { ...shadow, prNumber: report.prNumber } : report;
    if (!SELECTOR.test(identity.selectorVersion)) invalid('selector version');
    const pull = await matchingPull(run, identity, readPull);
    const tests = checkedPlan(plan, shadow, identity);
    await checkedPrMerge(readJson, repository, plan.revision, run.head_sha, identity.baseSha);
    const shards = await readShards(
      run,
      number,
      jobs,
      incomplete,
      plan.mode,
      get,
      tests,
      originAttempt,
    );
    const complete = fullCoverageComplete(plan.mode, tests, shards);
    if (!incomplete && !complete) invalid('authoritative coverage');
    const actual = compareShadowWithAuthoritative({
      shadowPlan: shadow,
      authoritativeResult: complete
        ? mergeAuthoritativeShardResults(shards, MOBILE_SHARD_COUNT)
        : { complete: false },
      prNumber: pull.number,
      headSha: run.head_sha,
    });
    if (incomplete) {
      if (complete || !same(report, actual)) invalid('false incomplete comparison');
      return attempt.status === 'completed' ? { misses: [], comparison: null } : null;
    }
    for (const key of [
      'authoritativeTotalSuites',
      'authoritativeFailedCount',
      'selectionFalseNegatives',
      'reuseFalseNegatives',
      'falseNegatives',
      'hasFalseNegative',
    ])
      if (!same(report[key], actual[key])) invalid(`comparison ${key}`);
    const misses = actual.falseNegatives.map((test) => ({
      sha: run.head_sha,
      test,
      kind: actual.selectionFalseNegatives.includes(test) ? 'skip' : 'reuse',
      runId: run.id,
      attempt: number,
      prNumber: pull.number,
      selectorVersion: report.selectorVersion,
    }));
    return {
      misses,
      comparison: {
        runId: run.id,
        headSha: run.head_sha,
        selectorVersion: report.selectorVersion,
        missedTests: actual.falseNegatives,
      },
    };
  };
}
