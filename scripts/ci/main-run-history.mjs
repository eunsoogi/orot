import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const FULL_SHA = /^[a-f0-9]{40}$/i;
const LISTED_RUNS = 100;
// A longer search costs more API requests than it saves, so such a check runs completely instead.
export const MAX_RUNS_READ = 40;
export const RUNS_READ_TOGETHER = 4;

export const unavailable = (detail) => ({
  healthy: false,
  reason: `recovery-check-unavailable (${detail})`,
});

/** Reject forks, non-main branches, untrusted events, and incomplete run metadata. */
export function isTrustedMainHostRun(run, repository, workflows) {
  const allowedEvents = workflows[run?.path];
  return Boolean(
    Array.isArray(allowedEvents) &&
    allowedEvents.includes(run.event) &&
    run.head_branch === 'main' &&
    run.repository?.full_name === repository &&
    run.head_repository?.full_name === repository &&
    run.head_repository?.fork !== true &&
    FULL_SHA.test(run.head_sha ?? '') &&
    Number.isSafeInteger(run.id) &&
    run.id > 0,
  );
}

function eventTime(item) {
  return Date.parse(item.completedAt ?? item.createdAt ?? '') || 0;
}

function compareNewestFirst(left, right) {
  return (
    eventTime(right) - eventTime(left) ||
    Number(right.runId ?? 0) - Number(left.runId ?? 0) ||
    Number(right.jobId ?? 0) - Number(left.jobId ?? 0)
  );
}

/** Keep skipping disabled after any trusted main failure until a newer trusted main
 * success on that commit or a descendant commit proves the regression is healed.
 */
export function evaluateMainHostRecovery(observations, { isAncestor } = {}) {
  if (!Array.isArray(observations) || observations.length === 0) {
    return { healthy: false, reason: 'recovery-check-unavailable' };
  }
  const sorted = [...observations].sort(compareNewestFirst);
  const latestFailure = sorted.find((entry) => entry.conclusion !== 'success');
  if (!latestFailure) {
    return { healthy: true, reason: 'healthy', latestSuccess: sorted[0] };
  }
  const latestSuccess = sorted.find((entry) => entry.conclusion === 'success');
  const newer =
    latestSuccess &&
    (eventTime(latestSuccess) > eventTime(latestFailure) ||
      (eventTime(latestSuccess) === eventTime(latestFailure) &&
        Number(latestSuccess.runId ?? 0) > Number(latestFailure.runId ?? 0)));
  if (
    newer &&
    typeof isAncestor === 'function' &&
    isAncestor(latestFailure.headSha.toLowerCase(), latestSuccess.headSha.toLowerCase()) === true
  ) {
    return { healthy: true, reason: 'healthy', latestSuccess, healedFailure: latestFailure };
  }
  return {
    healthy: false,
    reason: 'missed-failure-recovery',
    failedRunId: latestFailure.runId,
    failedJobId: latestFailure.jobId,
    failedSha: latestFailure.headSha.toLowerCase(),
    failedWorkflow: latestFailure.workflowPath,
    failedConclusion: latestFailure.conclusion,
  };
}

export function gitIsAncestor(olderSha, newerSha, root = ROOT) {
  if (!FULL_SHA.test(olderSha ?? '') || !FULL_SHA.test(newerSha ?? '')) return false;
  const result = spawnSync('git', ['-C', root, 'merge-base', '--is-ancestor', olderSha, newerSha], {
    stdio: 'ignore',
  });
  return !result.error && result.status === 0;
}

export function createGithubFetcher(token) {
  return async (path) => {
    const response = await fetch(`https://api.github.com/${path}`, {
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'X-GitHub-Api-Version': '2022-11-28',
      },
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) {
      throw new Error(`GitHub API ${response.status} for ${path}`);
    }
    return response.json();
  };
}

/**
 * List one workflow's newest main runs in one request, so no run can move between pages.
 * Unfinished runs are included because a rerun hides the result that it is replacing.
 */
export async function listMainRuns(workflowPath, workflows, repository, readJson) {
  const file = workflowPath.split('/').at(-1);
  const { total_count: total, workflow_runs: runs } = await readJson(
    `repos/${repository}/actions/workflows/${file}/runs?branch=main&per_page=${LISTED_RUNS}`,
  );
  if (!Number.isSafeInteger(total) || runs.length !== Math.min(total, LISTED_RUNS))
    throw new Error('main run list is incomplete');
  // Run IDs grow, so a repeated or misplaced entry shows that the list is not continuous.
  if (runs.some((run, index) => index > 0 && !(run.id < runs[index - 1].id)))
    throw new Error('main run list is out of order');
  // A fork's branch can also be named main, but its pull request events are not main's results.
  const own = runs.filter((run) => workflows[workflowPath].includes(run.event));
  if (
    !own.every(
      (run) => run.path === workflowPath && isTrustedMainHostRun(run, repository, workflows),
    )
  )
    throw new Error('main run list has an unknown run');
  // A newer push ends the run of an older main commit. That run has no result, and the newer one tests
  // the same changes.
  const newestPush = Math.max(
    0,
    ...own.filter(({ event }) => event === 'push').map(({ id }) => id),
  );
  const superseded = (run) =>
    run.event === 'push' && run.conclusion === 'cancelled' && run.id < newestPush;
  return {
    runs: own.filter((run) => !superseded(run)),
    oldestListed: total > runs.length ? runs.at(-1).id : 0,
  };
}

/** An older run still matters if it finished after a pass, or tested a commit that the pass lacks. */
export function mayContradict(run, pass, contains) {
  return (
    run.status !== 'completed' ||
    !(Date.parse(run.updated_at) <= Date.parse(pass.completedAt)) ||
    !contains(pass.headSha, run.head_sha)
  );
}

/** Return what one run says about a check, or null when the run did not need that check. */
function observe(run, jobs, { matches, gate: gateName }) {
  const job = jobs.find(({ name }) => matches(name));
  const finished = run.status === 'completed';
  let conclusion = job?.status === 'completed' ? (job.conclusion ?? 'unknown') : null;
  if (!conclusion) {
    // A first attempt in progress has no result yet. A rerun replaced a result that may have failed,
    // and a run that ended without success may have stopped before it created the job.
    if (finished ? run.conclusion === 'success' : run.run_attempt === 1) return null;
    conclusion = finished ? (run.conclusion ?? 'unknown') : 'rerun-in-progress';
  }
  if (conclusion === 'skipped') {
    // A gated check waits for another one, whose failure skips a check that was needed.
    const gate = gateName && jobs.find(({ name }) => name === gateName);
    if (!gate || gate.conclusion === 'success') return null;
    conclusion = gate.conclusion ?? 'unknown';
  }
  return {
    workflowPath: run.path,
    runId: run.id,
    jobId: job?.id,
    headSha: run.head_sha,
    conclusion,
    completedAt: job?.completed_at ?? run.updated_at,
    createdAt: run.created_at,
  };
}

/**
 * Walk back from main's newest run to each check's newest result, across every workflow that can
 * report it. A pass counts only when no run that could contradict it stays unread; skipped jobs
 * never close such a gap.
 * @param workflows trusted events by workflow path
 * @param checks `{ name, matches(jobName), gate? }` for each check to judge
 */
export async function readMainHealth(workflows, checks, { repository, readJson, isAncestor }) {
  const lists = await Promise.all(
    Object.keys(workflows).map((path) => listMainRuns(path, workflows, repository, readJson)),
  );
  const unread = lists.flatMap(({ runs }) => runs).sort((left, right) => right.id - left.id);
  // Runs older than a cut list are unknown, so a pass must be newer than every such list's end.
  const oldestListed = Math.max(...lists.map((list) => list.oldestListed));
  const results = new Map(checks.map((check) => [check, []]));
  const contained = new Map();
  const contains = (newer, older) => {
    const key = `${older} ${newer}`;
    if (!contained.has(key)) contained.set(key, older === newer || isAncestor(older, newer));
    return contained.get(key) === true;
  };
  const needs = (check, run) => {
    const newest = results.get(check)[0];
    if (!newest) return true;
    if (newest.conclusion !== 'success') return false;
    return mayContradict(run, newest, contains);
  };
  const needed = (run) => checks.some((check) => needs(check, run));
  for (let read = 0; read < MAX_RUNS_READ;) {
    const batch = unread
      .filter(needed)
      .slice(0, Math.min(RUNS_READ_TOGETHER, MAX_RUNS_READ - read));
    if (!batch.length) break;
    const jobLists = await Promise.all(
      batch.map((run) =>
        readJson(`repos/${repository}/actions/runs/${run.id}/jobs?per_page=100&filter=latest`),
      ),
    );
    for (const [index, { total_count: total, jobs }] of jobLists.entries()) {
      if (jobs.length !== total) throw new Error('job list is incomplete');
      const run = batch[index];
      unread.splice(unread.indexOf(run), 1);
      for (const check of checks) {
        const result = observe(run, jobs, check);
        if (result) results.get(check).push(result);
      }
    }
    read += batch.length;
  }
  return Object.fromEntries(
    checks.map((check) => {
      const observed = results.get(check);
      if (unread.some((run) => needs(check, run)))
        return [check.name, unavailable(`needs more than ${MAX_RUNS_READ} main runs`)];
      if (!observed.length) return [check.name, unavailable('no result on main')];
      if (observed[0].conclusion === 'success' && observed[0].runId < oldestListed)
        return [check.name, unavailable(`needs main runs older than the newest ${LISTED_RUNS}`)];
      // Each failure needs its own proof, because a pass can contain one failed commit and lack another.
      const passes = observed.filter(({ conclusion }) => conclusion === 'success');
      const failures = observed.filter(({ conclusion }) => conclusion !== 'success');
      const verdicts = (failures.length ? failures : [null]).map((failure) =>
        evaluateMainHostRecovery(failure ? [failure, ...passes] : passes, { isAncestor }),
      );
      return [check.name, verdicts.find(({ healthy }) => !healthy) ?? verdicts[0]];
    }),
  );
}
