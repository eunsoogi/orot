import { isDeepStrictEqual } from 'node:util';
import {
  PLAN_SCHEMA_VERSION,
  countDispositions,
  plannedShardCount,
  selectedPlanProblems,
} from './mobile-selection-plan.mjs';
import { readAllPrEvidencePages } from './mobile-pr-run-inventory.mjs';

export function invalidPrComparison(detail) {
  throw new Error(`unconfirmed PR comparison: ${detail}`);
}
const invalid = invalidPrComparison;

const SHA = /^[0-9a-f]{40}$/;

/** Validate historical dispositions without reviving their execution authority. Older plans
 * included a reuse count; the current live validator sees a read-only normalized ledger. */
export function archivedPrPlanTests(plan) {
  if (
    plan?.schemaVersion !== PLAN_SCHEMA_VERSION ||
    !['full', 'selected'].includes(plan.mode) ||
    !SHA.test(plan.revision) ||
    !plan.tests ||
    typeof plan.tests !== 'object' ||
    Array.isArray(plan.tests)
  )
    invalid('archived execution plan identity');
  const tests = Object.keys(plan.tests);
  const legacy = Object.hasOwn(plan.counts ?? {}, 'reuse');
  let reused = 0;
  const normalized = { ...plan, tests: {} };
  for (const path of tests) {
    const disposition = plan.tests[path];
    if (
      !path.startsWith('apps/mobile/') ||
      path.split('/').includes('..') ||
      !['run', 'skip', 'reuse'].includes(disposition?.action)
    )
      invalid('archived execution plan disposition');
    if (disposition.action === 'reuse') {
      if (
        !legacy ||
        !Number.isSafeInteger(disposition.runId) ||
        disposition.runId <= 0 ||
        !SHA.test(disposition.headSha)
      )
        invalid('archived reusable disposition');
      reused += 1;
      normalized.tests[path] = { action: 'skip', reason: 'not-affected' };
    } else normalized.tests[path] = disposition;
  }
  const { run, skip } = countDispositions(normalized);
  const counts = legacy ? { run, reuse: reused, skip: skip - reused } : { run, skip };
  if (
    !tests.length ||
    !isDeepStrictEqual(plan.counts, counts) ||
    (plan.mode === 'full' && run !== tests.length) ||
    (plan.mode === 'selected' &&
      (!run || selectedPlanProblems({ plan: normalized, tests, revision: plan.revision }).length))
  )
    invalid('archived execution plan coverage');
  return tests;
}

/** Match the immutable checkout parents, never the PR's mutable current head/base metadata. */
export async function checkedPrMerge(readJson, repository, revision, head, base) {
  const commit = await readJson(`repos/${repository}/git/commits/${revision}`);
  const parents = commit?.parents?.map(({ sha }) => sha);
  if (
    commit?.sha !== revision ||
    parents?.length !== 2 ||
    !SHA.test(parents[0]) ||
    parents[1] !== head ||
    (base !== undefined && parents[0] !== base)
  )
    invalid('tested merge revision');
}

async function artifact(readJson, download, repository, run, name, file, optional = false) {
  const path = `repos/${repository}/actions/runs/${run.id}/artifacts?name=${encodeURIComponent(name)}`;
  const entries = await readAllPrEvidencePages(readJson, path, 'artifacts');
  if (!entries.length && optional) return null;
  if (entries.length !== 1 || entries[0].name !== name || entries[0].expired !== false)
    invalid(`artifact ${name}`);
  const identity = entries[0].workflow_run;
  if (
    identity?.id !== run.id ||
    identity.repository_id !== run.repository.id ||
    identity.head_repository_id !== run.head_repository.id ||
    identity.head_sha !== run.head_sha ||
    identity.head_branch !== run.head_branch
  )
    invalid(`artifact origin ${name}`);
  return download(run.id, name, file);
}

const selectionJob = (job) => job.name === 'Select Unit Test scope';

export function createPrAttemptArtifacts({ repository, readJson, download }) {
  const get = (run, name, file, optional) =>
    artifact(readJson, download, repository, run, name, file, optional);
  async function jobsFor(run, attempt) {
    const jobs = await readAllPrEvidencePages(
      readJson,
      `repos/${repository}/actions/runs/${run.id}/attempts/${attempt}/jobs`,
      'jobs',
    );
    if (
      jobs.some(
        (job) =>
          job.run_id !== run.id ||
          job.head_sha !== run.head_sha ||
          !Number.isSafeInteger(job.run_attempt) ||
          job.run_attempt < 1 ||
          job.run_attempt > attempt,
      )
    )
      invalid('job attempt identity');
    return jobs;
  }

  async function fullPlan(run, attempt, jobs) {
    // Failed-job reruns can inherit the exact earlier selection output. A fresh
    // selection (whether it succeeded or failed) cannot substitute an old plan.
    for (let previous = attempt; previous > 0; previous -= 1) {
      const selection = (previous === attempt ? jobs : await jobsFor(run, previous)).filter(
        (job) => selectionJob(job) && job.run_attempt === previous,
      );
      const plan = await get(run, `ci-mobile-plan-${run.id}-${previous}`, 'plan.json', true);
      if (plan) {
        if (selection.length !== 1 || selection[0].conclusion !== 'success')
          invalid('unconfirmed selection plan producer');
        return plan;
      }
      if (selection.length) invalid('missing selection plan of actual attempt');
    }
    invalid('missing full execution plan');
  }

  return { get, jobsFor, fullPlan };
}

/** Only a positively canceled/skipped or inherited lane explains an absent current
 * attempt result. A successful/failed current job with missing evidence is unknown. */
export async function readPrAttemptShards(run, number, jobs, incomplete, plan, get, tests) {
  if (plan.mode === 'selected' && incomplete) return [];
  const shards = [];
  const inventory = new Set(tests);
  const seen = new Set();
  let positivelyIncomplete = false;
  for (let lane = 1; lane <= plannedShardCount(plan); lane += 1) {
    const producers = jobs.filter((job) => job.name.startsWith(`mobile_shard_${lane} / `));
    const current = producers.filter((job) => job.run_attempt === number);
    if (current.length > 1) invalid('ambiguous shard producer');
    const job = current[0];
    const absent =
      incomplete &&
      (['cancelled', 'skipped'].includes(job?.conclusion) ||
        (!job && producers.some((producer) => producer.run_attempt < number)));
    const shard = await get(
      run,
      `ci-unit-component-mobile-${lane}-${run.id}-${number}`,
      'jest-sanitized.json',
      absent,
    );
    if (shard) {
      if (!job || !['success', 'failure', 'cancelled'].includes(job.conclusion))
        invalid('shard producer');
      if (!Array.isArray(shard.passedTests) || !Array.isArray(shard.failedTests))
        invalid('shard result shape');
      const paths = [...shard.passedTests, ...shard.failedTests];
      if (paths.length !== shard.totalSuites) invalid('shard result count');
      for (const path of paths) {
        if (!inventory.has(path) || seen.has(path)) invalid('shard result paths');
        seen.add(path);
      }
      if (shard.complete !== true && !absent) invalid('unconfirmed incomplete shard');
      if (absent && shard.complete !== true) positivelyIncomplete = true;
      shards.push(shard);
    } else if (absent) positivelyIncomplete = true;
  }
  if (incomplete && !positivelyIncomplete) invalid('no actual incomplete lane');
  return shards;
}
