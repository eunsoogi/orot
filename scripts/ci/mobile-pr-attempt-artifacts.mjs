import { isDeepStrictEqual } from 'node:util';
import {
  MOBILE_SHARD_COUNT,
  PLAN_SCHEMA_VERSION,
  countDispositions,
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
const parsedTime = (value) => (typeof value === 'string' ? Date.parse(value) : NaN);
const sameTime = (a, b) => Number.isFinite(parsedTime(a)) && parsedTime(a) === parsedTime(b);

/** /attempts/{n}/jobs assigns inherited jobs new IDs and run_attempt n while copying
 * their original execution timestamps, conclusion, and positive runner ID verbatim. */
function sameJobExecution(current, previous) {
  return Boolean(
    current &&
    previous &&
    current.name === previous.name &&
    current.status === 'completed' &&
    previous.status === 'completed' &&
    typeof current.conclusion === 'string' &&
    current.conclusion === previous.conclusion &&
    sameTime(current.started_at, previous.started_at) &&
    sameTime(current.completed_at, previous.completed_at) &&
    Number.isSafeInteger(current.runner_id) &&
    current.runner_id > 0 &&
    current.runner_id === previous.runner_id,
  );
}

export function createPrAttemptArtifacts({ repository, readJson, download }) {
  const historicalJobs = new Map();
  const get = (run, name, file, optional) =>
    artifact(readJson, download, repository, run, name, file, optional);
  async function jobsFor(run, attempt) {
    const cacheKey = `${run.id}:${attempt}`;
    if (attempt < run.run_attempt && historicalJobs.has(cacheKey))
      return historicalJobs.get(cacheKey);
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
    if (attempt < run.run_attempt) historicalJobs.set(cacheKey, jobs);
    return jobs;
  }

  async function originAttempt(run, attempt, job, currentJobs) {
    let origin = job.run_attempt;
    let candidate = job;
    while (origin > 1) {
      const priorJobs = origin - 1 === attempt ? currentJobs : await jobsFor(run, origin - 1);
      const prior = priorJobs.filter((entry) => entry.name === candidate.name);
      if (prior.length !== 1 || !sameJobExecution(candidate, prior[0])) break;
      candidate = prior[0];
      origin = candidate.run_attempt;
    }
    return origin;
  }

  async function executedJobs(run, attempt, jobs, predicate) {
    const matched = [];
    for (const job of jobs.filter(predicate))
      if ((await originAttempt(run, attempt, job, jobs)) === attempt) matched.push(job);
    return matched;
  }

  async function fullPlan(run, attempt, jobs) {
    // Walk back only when selection was inherited; a fresh selection in `attempt`
    // must provide its own -{attempt} plan and never substitute an earlier one.
    for (let previous = attempt; previous > 0; previous -= 1) {
      const sourceJobs = previous === attempt ? jobs : await jobsFor(run, previous);
      const found = sourceJobs.filter((job) => selectionJob(job) && job.run_attempt === previous);
      if (found.length > 1) invalid('unconfirmed selection plan producer');
      if (!found.length) continue;
      if (found[0].conclusion !== 'success') invalid('unconfirmed selection plan producer');
      const origin = await originAttempt(run, previous, found[0], sourceJobs);
      const plan = await get(run, `ci-mobile-plan-${run.id}-${origin}`, 'plan.json', true);
      if (plan) return plan;
      invalid(
        origin === attempt
          ? 'missing selection plan of actual attempt'
          : 'missing full execution plan',
      );
    }
    invalid('missing full execution plan');
  }

  return { get, jobsFor, originAttempt, executedJobs, fullPlan };
}

/** Only a positively canceled/skipped or inherited lane explains an absent current
 * attempt result. A successful/failed current job with missing evidence is unknown. */
export async function readPrAttemptShards(
  run,
  number,
  jobs,
  incomplete,
  mode,
  get,
  tests,
  originFor = async (_run, _number, job) => job?.run_attempt ?? null,
) {
  if (mode === 'selected' && incomplete) return [];
  const shards = [];
  const inventory = new Set(tests);
  const seen = new Set();
  let positivelyIncomplete = false;
  for (let lane = 1; lane <= MOBILE_SHARD_COUNT; lane += 1) {
    const producers = jobs.filter((job) => job.name.startsWith(`mobile_shard_${lane} / `));
    const current = producers.filter((job) => job.run_attempt === number);
    if (current.length > 1) invalid('ambiguous shard producer');
    const job = current[0];
    const origin = job ? await originFor(run, number, job, jobs) : null;
    const inherited =
      (origin !== null && origin < number) ||
      (!job && producers.some((producer) => producer.run_attempt < number));
    const executedHere = origin === number;
    const absent =
      incomplete &&
      (inherited || (executedHere && ['cancelled', 'skipped'].includes(job.conclusion)));
    const shard = await get(
      run,
      `ci-unit-component-mobile-${lane}-${run.id}-${number}`,
      'jest-sanitized.json',
      absent,
    );
    if (shard) {
      if (!executedHere || !['success', 'failure', 'cancelled'].includes(job.conclusion))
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
