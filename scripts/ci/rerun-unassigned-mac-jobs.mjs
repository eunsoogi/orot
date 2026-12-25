import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { IOS_COMPILE_WORKFLOW } from './ios-compile-inputs.mjs';
import { REAL_COMPILE_JOB, REPOSITORY, SHA, posInt } from './ios-compile-proof.mjs';
import { createGithubFetcher } from './main-run-history.mjs';

/**
 * Attempts of one run, counting the first one and manual reruns. docs/ci-performance.md has the
 * measured shares: about 3% of requests should still miss after four attempts. Each miss takes at
 * least 15 minutes, so more attempts would mostly hide a longer shortage.
 */
export const MAX_ATTEMPTS = 4;
export const NOT_ACQUIRED =
  'The job was not acquired by Runner of type hosted even after multiple attempts';
/** The most that GitHub returns at once. This list has no total, so a full page may be incomplete. */
const ANNOTATION_PAGE = 50;
const MAC_LABEL = 'xcode-27';
const REPOSITORY_ID = 1400991370;
/** The only Mac job of each workflow, by exact name. A rerun cannot reach any other workflow. */
export const MAC_JOBS = Object.freeze({
  [IOS_COMPILE_WORKFLOW]: REAL_COMPILE_JOB,
  '.github/workflows/unit-test.yml': 'Swift host regressions',
});
// Whoever starts a run by hand also watches it, so workflow_dispatch is left to them.
const EVENTS = new Set(['pull_request', 'push', 'schedule']);

const skip = (reason) => ({ rerun: false, reason });

/** GitHub cancelled the job before any runner took it. A started or superseded job never matches. */
function neverStarted(job) {
  return (
    job.status === 'completed' &&
    job.conclusion === 'cancelled' &&
    !job.runner_id &&
    Array.isArray(job.steps) &&
    job.steps.length === 0 &&
    job.labels?.length === 1 &&
    job.labels[0] === MAC_LABEL
  );
}

function runProblem(run, { runId, attempt }) {
  if (run?.id !== runId || run.run_attempt !== attempt) return 'attempt-already-replaced';
  if (run.repository?.id !== REPOSITORY_ID || run.head_repository?.id !== REPOSITORY_ID)
    return 'other-repository';
  if (!Object.hasOwn(MAC_JOBS, run.path)) return 'other-workflow';
  if (!EVENTS.has(run.event)) return 'other-event';
  if (run.status !== 'completed' || run.conclusion === 'success') return 'nothing-missing';
  if (!SHA.test(run.head_sha ?? '') || !run.head_branch) return 'invalid-run';
  if (run.event !== 'pull_request' && run.head_branch !== 'main') return 'other-branch';
  return attempt < MAX_ATTEMPTS ? null : 'attempt-limit';
}

/**
 * A rerun joins the concurrency group of its pull request and cancels what runs there. So an
 * outdated run must stay finished, or it would end the checks of the newest commit.
 */
async function outdated(run, read) {
  const file = run.path.split('/').at(-1);
  const { total_count: total, workflow_runs: runs } = await read(
    `actions/workflows/${file}/runs?event=${run.event}&head_sha=${run.head_sha}&per_page=100`,
  );
  if (!Array.isArray(runs) || total !== runs.length || !runs.some(({ id }) => id === run.id))
    return 'run-list-incomplete';
  if (runs.some(({ id }) => id > run.id)) return 'newer-run';
  if (run.event !== 'pull_request') return null;
  const head = encodeURIComponent(`${REPOSITORY.split('/')[0]}:${run.head_branch}`);
  const pulls = await read(`pulls?state=open&head=${head}&per_page=100`);
  // One branch with several pull requests cannot be matched to this run with certainty.
  if (!Array.isArray(pulls) || pulls.length !== 1) return 'no-single-open-pull-request';
  return pulls[0].head?.sha === run.head_sha && pulls[0].head.repo?.id === REPOSITORY_ID
    ? null
    : 'newer-commit';
}

/** Decide from fresh API records whether one finished attempt lost only its Mac. */
export async function selectUnassignedMacJob({ runId, attempt }, read) {
  if (!posInt(runId) || !posInt(attempt)) return skip('invalid-event');
  const run = await read(`actions/runs/${runId}`);
  const problem = runProblem(run, { runId, attempt });
  if (problem) return skip(problem);

  const { total_count: total, jobs } = await read(
    `actions/runs/${runId}/attempts/${attempt}/jobs?per_page=100`,
  );
  if (!Array.isArray(jobs) || total !== jobs.length) return skip('job-list-incomplete');
  const cancelled = jobs.filter((job) => job.conclusion === 'cancelled');
  if (!cancelled.length) return skip('no-unassigned-mac-job');
  const [job] = cancelled;
  // Another cancelled job means that a person or a newer run stopped this one on purpose.
  if (
    cancelled.length !== 1 ||
    job.name !== MAC_JOBS[run.path] ||
    !posInt(job.id) ||
    job.run_id !== runId ||
    job.run_attempt !== attempt ||
    job.head_sha !== run.head_sha ||
    !neverStarted(job)
  )
    return skip('cancelled-for-another-reason');
  const annotations = await read(`check-runs/${job.id}/annotations?per_page=${ANNOTATION_PAGE}`);
  if (!Array.isArray(annotations) || annotations.length >= ANNOTATION_PAGE)
    return skip('annotation-list-incomplete');
  if (!annotations.length || annotations.some(({ message }) => message !== NOT_ACQUIRED))
    return skip('cancelled-for-another-reason');

  const reason = await outdated(run, read);
  if (reason) return skip(reason);
  return { rerun: true, reason: 'mac-not-acquired', jobId: job.id, job: job.name, path: run.path };
}

/** Rerun that one job. GitHub also repeats the jobs that depend on it and keeps all other results. */
export async function requestJobRerun(jobId, token, fetchImpl = fetch) {
  const response = await fetchImpl(
    `https://api.github.com/repos/${REPOSITORY}/actions/jobs/${jobId}/rerun`,
    {
      method: 'POST',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'X-GitHub-Api-Version': '2022-11-28',
      },
      signal: AbortSignal.timeout(10_000),
    },
  );
  // This request is not repeated: a lost answer may hide an accepted rerun.
  if (!response.ok) throw new Error(`GitHub API ${response.status} for the rerun of job ${jobId}`);
}

async function main(env) {
  const { workflow_run: event } = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
  if (env.GITHUB_REPOSITORY !== REPOSITORY || env.GITHUB_EVENT_NAME !== 'workflow_run')
    throw new Error('This script only handles finished runs of its own repository');
  if (!env.GITHUB_TOKEN) throw new Error('GITHUB_TOKEN is required');
  const fetchJson = createGithubFetcher(env.GITHUB_TOKEN);
  const source = { runId: event?.id, attempt: event?.run_attempt };
  const decision = await selectUnassignedMacJob(source, (path) =>
    fetchJson(`repos/${REPOSITORY}/${path}`),
  );
  if (decision.rerun) await requestJobRerun(decision.jobId, env.GITHUB_TOKEN);
  // One line for each finished run lets later measurements count reruns and what became of them.
  const record = JSON.stringify({ ...source, maxAttempts: MAX_ATTEMPTS, ...decision });
  console.log(`unassigned_mac_rerun ${record}`);
  if (decision.rerun && env.GITHUB_STEP_SUMMARY)
    appendFileSync(
      env.GITHUB_STEP_SUMMARY,
      `Requested attempt ${source.attempt + 1} of at most ${MAX_ATTEMPTS} for \`${decision.job}\`` +
        ` in run ${source.runId}, because GitHub assigned no Mac.\n`,
    );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await main(process.env);
