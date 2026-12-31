import { isDeepStrictEqual } from 'node:util';
import { FEWEST_SHARDS, PLAN_SCHEMA_VERSION, plannedShardCount } from './mobile-selection-plan.mjs';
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

/** The Actions run's pull_requests entries can reflect the PR's *current* head/base.
 * Bind the stable PR number and repositories here, and the archived SHA pair to the
 * exact tested merge commit below. Never borrow the later PR's SHA. */
function matchingPull(run, report) {
  const pull = (run.pull_requests ?? []).find(({ number }) => number === report.prNumber);
  if (
    !pull ||
    pull.head?.repo?.id !== run.repository.id ||
    pull.base?.repo?.id !== run.repository.id ||
    !SHA.test(report.baseSha) ||
    report.headSha !== run.head_sha
  )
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
const mobileJob = (job) => /^mobile_shard_\d+ \/ /.test(job.name);
export function createPrAttemptReader({ repository, readJson, download }) {
  const { get, jobsFor, fullPlan } = createPrAttemptArtifacts({ repository, readJson, download });

  return async function readAttempt(run, attempt) {
    const number = attempt.run_attempt;
    const name = `ci-mobile-shadow-pilot-${run.id}-${number}`;
    const report = await get(run, name, 'comparison.json', true);
    if (!report) {
      if (attempt.status !== 'completed') return null;
      const jobs = await jobsFor(run, number);
      const compared = jobs.some((job) => shadowJob(job) && job.conclusion === 'success');
      const settled = jobs.filter(
        (job) => mobileJob(job) && ['success', 'failure'].includes(job.conclusion),
      ).length;
      const plan = (compared || settled >= FEWEST_SHARDS) && (await fullPlan(run, number, jobs));
      if (plan && (compared || settled === plannedShardCount(plan))) {
        // An actual selected plan cannot qualify even if every lane ran.
        if (plan.mode !== 'selected') invalid('authoritative comparison missing');
        archivedPrPlanTests(plan);
        await checkedPrMerge(readJson, repository, plan.revision, run.head_sha);
        if (
          !(run.pull_requests ?? []).some(
            (pull) =>
              Number.isSafeInteger(pull.number) &&
              pull.head?.repo?.id === run.repository.id &&
              pull.base?.repo?.id === run.repository.id,
          )
        )
          invalid('selected-only pull identity');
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
    if (
      !jobs.some(
        (job) => shadowJob(job) && job.conclusion === 'success' && job.run_attempt === number,
      )
    )
      return attempt.status === 'completed' ? invalid('comparison job') : null;
    const shadow = await get(run, name, 'selection-plan.json');
    const plan = await fullPlan(run, number, jobs);
    // Incomplete reports intentionally omit these fields; the archived shadow plan
    // and tested revision must positively establish them instead.
    const identity = incomplete ? { ...shadow, prNumber: report.prNumber } : report;
    if (!SELECTOR.test(identity.selectorVersion)) invalid('selector version');
    const pull = matchingPull(run, identity);
    const tests = checkedPlan(plan, shadow, identity);
    await checkedPrMerge(readJson, repository, plan.revision, run.head_sha, identity.baseSha);
    const shards = await readShards(run, number, jobs, incomplete, plan, get, tests);
    const complete = fullCoverageComplete(plan.mode, tests, shards, plannedShardCount(plan));
    if (!incomplete && !complete) invalid('authoritative coverage');
    const actual = compareShadowWithAuthoritative({
      shadowPlan: shadow,
      authoritativeResult: complete
        ? mergeAuthoritativeShardResults(shards, plannedShardCount(plan))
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
