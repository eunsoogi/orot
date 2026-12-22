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
});
const POLICY_CHECK = 'CI, release, and quality gate tests';
const INPUT_AUDIT = 'Policy test input audit';
const RUNS_PER_QUERY = 10;

const workflowFor = (check) =>
  check === POLICY_CHECK || check === INPUT_AUDIT ? 'policy-check.yml' : 'code-quality.yml';

/** Read the newest complete result of each check on main from at most two short run lists. */
async function observations(file, checks, repository, readJson) {
  const query = `repos/${repository}/actions/workflows/${file}/runs?branch=main&status=completed`;
  const lists = await Promise.all([
    readJson(`${query}&per_page=${RUNS_PER_QUERY}`),
    readJson(`${query}&event=schedule&per_page=2`),
  ]);
  const runs = [
    ...new Map(lists.flatMap((list) => list.workflow_runs).map((run) => [run.id, run])).values(),
  ].filter(
    (run) =>
      run.path === `.github/workflows/${file}` &&
      isTrustedMainHostRun(run, repository, COMPLETE_CHECK_WORKFLOWS),
  );
  const jobs = await Promise.all(
    runs.map(async (run) => {
      const list = await readJson(
        `repos/${repository}/actions/runs/${run.id}/jobs?per_page=100&filter=latest`,
      );
      return list.jobs.map((job) => ({ run, job }));
    }),
  );
  return Object.fromEntries(
    checks.map((check) => [
      check,
      jobs
        .flat()
        // A skipped job proves nothing. Every other unfinished or failed state counts against main.
        .filter(({ job }) => job.name === check && job.conclusion !== 'skipped')
        .map(({ run, job }) => ({
          workflowPath: run.path,
          runId: run.id,
          jobId: job.id,
          headSha: run.head_sha,
          conclusion: job.conclusion,
          completedAt: job.completed_at,
          createdAt: job.started_at,
        })),
    ]),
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
  const results = Object.assign(
    {},
    ...(await Promise.all(
      files.map((file) =>
        observations(
          file,
          wanted.filter((check) => workflowFor(check) === file),
          env.GITHUB_REPOSITORY,
          readJson,
        ),
      ),
    )),
  );
  const health = Object.fromEntries(
    wanted.map((check) => [check, evaluateMainHostRecovery(results[check], { isAncestor })]),
  );
  if (health[POLICY_CHECK]?.healthy && !health[INPUT_AUDIT].healthy)
    health[POLICY_CHECK] = {
      ...health[INPUT_AUDIT],
      reason: `input-audit-${health[INPUT_AUDIT].reason}`,
    };
  return Object.fromEntries(checks.map((check) => [check, health[check]]));
}
