import {
  createGithubFetcher,
  evaluateMainHostRecovery,
  gitIsAncestor,
  isTrustedMainHostRun,
} from './swift-host-recovery.mjs';

// Pushes and manual runs publish release evidence; the schedule covers surfaces no push selected.
const EVENTS = Object.freeze(['push', 'workflow_dispatch', 'schedule']);
export const COMPLETE_CHECK_WORKFLOWS = Object.freeze({
  '.github/workflows/code-quality.yml': EVENTS,
  '.github/workflows/policy-check.yml': EVENTS,
  '.github/workflows/unit-test.yml': EVENTS,
});
const POLICY_CHECK = 'CI, release, and quality gate tests';
const INPUT_AUDIT = 'Policy test input audit';
const LISTED_RUNS = 100;
// A longer search costs more API requests than it saves, so such a check runs completely instead.
export const MAX_RUNS_READ = 40;
const RUNS_READ_TOGETHER = 4;
const unavailable = (detail) => ({
  healthy: false,
  reason: `recovery-check-unavailable (${detail})`,
});

const workflowFor = (check) =>
  check === POLICY_CHECK || check === INPUT_AUDIT ? 'policy-check.yml' : 'code-quality.yml';

/**
 * List main's newest runs in one request, so no run can move between pages while they are read.
 * Unfinished runs are included because a rerun hides the result that it is replacing.
 */
export async function listMainRuns(file, repository, readJson) {
  const { total_count: total, workflow_runs: runs } = await readJson(
    `repos/${repository}/actions/workflows/${file}/runs?branch=main&per_page=${LISTED_RUNS}`,
  );
  if (!Number.isSafeInteger(total) || runs.length !== Math.min(total, LISTED_RUNS))
    throw new Error('main run list is incomplete');
  // Run IDs grow, so a repeated or misplaced entry shows that the list is not continuous.
  if (runs.some((run, index) => index > 0 && !(run.id < runs[index - 1].id)))
    throw new Error('main run list is out of order');
  // A fork's branch can also be named main, but its pull request events are not main's results.
  const own = runs.filter((run) => EVENTS.includes(run.event));
  const trusted = (run) =>
    run.path === `.github/workflows/${file}` &&
    isTrustedMainHostRun({ ...run, status: 'completed' }, repository, COMPLETE_CHECK_WORKFLOWS);
  if (!own.every(trusted)) throw new Error('main run list has an unknown run');
  return own;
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
function observe(run, jobs, check) {
  const job = jobs.find(({ name }) => name === check);
  const finished = run.status === 'completed';
  let conclusion = job?.status === 'completed' ? (job.conclusion ?? 'unknown') : null;
  if (!conclusion) {
    // A first attempt in progress has no result yet. A rerun replaced a result that may have failed,
    // and a run that ended without success may have stopped before it created the job.
    if (finished ? run.conclusion === 'success' : run.run_attempt === 1) return null;
    conclusion = finished ? (run.conclusion ?? 'unknown') : 'rerun-in-progress';
  }
  if (conclusion === 'skipped') {
    // The audit waits for the policy check, whose failure skips an audit that was needed.
    const gate = check === INPUT_AUDIT && jobs.find(({ name }) => name === POLICY_CHECK);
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
 * Walk back from main's newest run to each check's newest result. A pass counts only when no run
 * that could contradict it stays unread; skipped jobs never close such a gap.
 */
async function workflowHealth(file, checks, repository, readJson, isAncestor) {
  const unread = await listMainRuns(file, repository, readJson);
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
    const lists = await Promise.all(
      batch.map((run) =>
        readJson(`repos/${repository}/actions/runs/${run.id}/jobs?per_page=100&filter=latest`),
      ),
    );
    for (const [index, { total_count: total, jobs }] of lists.entries()) {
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
        return [check, unavailable(`needs more than ${MAX_RUNS_READ} main runs`)];
      if (!observed.length) return [check, unavailable('no result on main')];
      // Each failure needs its own proof, because a pass can contain one failed commit and lack another.
      const passes = observed.filter(({ conclusion }) => conclusion === 'success');
      const failures = observed.filter(({ conclusion }) => conclusion !== 'success');
      const verdicts = (failures.length ? failures : [null]).map((failure) =>
        evaluateMainHostRecovery(failure ? [failure, ...passes] : passes, { isAncestor }),
      );
      return [check, verdicts.find(({ healthy }) => !healthy) ?? verdicts[0]];
    }),
  );
}

/**
 * Report whether main's complete runs still support narrowing each named check.
 * A failure there is one that a narrowed pull request missed, so the check stays complete until a
 * later main commit passes it. Unknown history gives the same answer as a failure.
 */
export async function mainCheckHealth(
  checks,
  { env = process.env, fetchJson, isAncestor = gitIsAncestor } = {},
) {
  if (!fetchJson && !env.GITHUB_TOKEN) throw new Error('GITHUB_TOKEN is required');
  const readJson = fetchJson ?? createGithubFetcher(env.GITHUB_TOKEN);
  // The audit proves the policy catalogue, so its failure also widens the policy tests.
  const wanted = checks.includes(POLICY_CHECK) ? [...checks, INPUT_AUDIT] : checks;
  const files = [...new Set(wanted.map(workflowFor))];
  const health = Object.assign(
    {},
    ...(await Promise.all(
      files.map(async (file) => {
        const own = wanted.filter((check) => workflowFor(check) === file);
        try {
          return await workflowHealth(file, own, env.GITHUB_REPOSITORY, readJson, isAncestor);
        } catch (error) {
          return Object.fromEntries(own.map((check) => [check, unavailable(error.message)]));
        }
      }),
    )),
  );
  if (health[POLICY_CHECK]?.healthy && !health[INPUT_AUDIT].healthy)
    health[POLICY_CHECK] = {
      ...health[INPUT_AUDIT],
      reason: `input-audit-${health[INPUT_AUDIT].reason}`,
    };
  return Object.fromEntries(checks.map((check) => [check, health[check]]));
}
