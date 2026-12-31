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
const INTEGRATION_WORKFLOW = '.github/workflows/integration-test.yml';
/**
 * The only Mac job of each workflow, by exact name. Integration Test has many, so there the label
 * decides. A rerun cannot reach any other workflow, so no UI test is ever repeated here.
 */
export const MAC_JOBS = Object.freeze({
  [IOS_COMPILE_WORKFLOW]: REAL_COMPILE_JOB,
  '.github/workflows/unit-test.yml': 'Swift host regressions',
  [INTEGRATION_WORKFLOW]: null,
});
const EVENTS = ['pull_request', 'push', 'schedule'];
/** Integration Test runs daily, or when a person starts it. */
const INTEGRATION_EVENTS = ['schedule', 'workflow_dispatch'];
/** These Linux jobs only judge the others, so they fail with a missed job and repeat with it. */
const VERDICT = /(?:^| \/ )Validate \/ [^/]+$/;

const skip = (reason) => ({ rerun: false, reason });

/** GitHub ended the job before any runner took it. All missed jobs on record say `cancelled`. */
const neverStarted = (job) =>
  ['cancelled', 'failure'].includes(job.conclusion) &&
  !job.runner_id &&
  Array.isArray(job.steps) &&
  job.steps.length === 0;

function maybeMissed(job, run) {
  return (
    neverStarted(job) &&
    job.status === 'completed' &&
    posInt(job.id) &&
    job.run_id === run.id &&
    job.run_attempt === run.run_attempt &&
    job.head_sha === run.head_sha &&
    [null, job.name].includes(MAC_JOBS[run.path]) &&
    job.labels?.length === 1 &&
    job.labels[0] === MAC_LABEL
  );
}

function runProblem(run, { runId, attempt }) {
  if (run?.id !== runId || run.run_attempt !== attempt) return 'attempt-already-replaced';
  if (run.repository?.id !== REPOSITORY_ID || run.head_repository?.id !== REPOSITORY_ID)
    return 'other-repository';
  if (!Object.hasOwn(MAC_JOBS, run.path)) return 'other-workflow';
  const events = run.path === INTEGRATION_WORKFLOW ? INTEGRATION_EVENTS : EVENTS;
  if (!events.includes(run.event)) return 'other-event';
  if (run.status !== 'completed' || run.conclusion === 'success') return 'nothing-missing';
  if (!SHA.test(run.head_sha ?? '') || !run.head_branch) return 'invalid-run';
  if (['push', 'schedule'].includes(run.event) && run.head_branch !== 'main') return 'other-branch';
  return attempt < MAX_ATTEMPTS ? null : 'attempt-limit';
}

/**
 * A rerun joins the concurrency group of its pull request or of main and cancels what runs there. So an
 * outdated run must stay finished, or it would end the checks of the newest commit. A run started by
 * hand cancels nothing and may test something else than a newer one, so only its commit counts.
 */
async function outdated(run, read) {
  if (run.event === 'workflow_dispatch')
    return run.head_branch === 'main' ? null : outdatedPullRequest(run, read);
  const file = run.path.split('/').at(-1);
  const { total_count: total, workflow_runs: runs } = await read(
    `actions/workflows/${file}/runs?event=${run.event}&head_sha=${run.head_sha}&per_page=100`,
  );
  if (!Array.isArray(runs) || total !== runs.length || !runs.some(({ id }) => id === run.id))
    return 'run-list-incomplete';
  if (runs.some(({ id }) => id > run.id)) return 'newer-run';
  if (run.event === 'pull_request') return outdatedPullRequest(run, read);
  if (run.event !== 'push') return null;
  const main = await read('branches/main');
  return main.commit?.sha === run.head_sha ? null : 'newer-commit';
}

async function outdatedPullRequest(run, read) {
  const head = encodeURIComponent(`${REPOSITORY.split('/')[0]}:${run.head_branch}`);
  const pulls = await read(`pulls?state=open&head=${head}&per_page=100`);
  // One branch with several pull requests cannot be matched to this run with certainty.
  if (!Array.isArray(pulls) || pulls.length !== 1) return 'no-single-open-pull-request';
  return pulls[0].head?.sha === run.head_sha && pulls[0].head.repo?.id === REPOSITORY_ID
    ? null
    : 'newer-commit';
}

/** The annotation tells a missing Mac from a cancellation by a person or by a newer push. */
async function unassignedProblem(jobs, read) {
  for (const { id } of jobs) {
    const annotations = await read(`check-runs/${id}/annotations?per_page=${ANNOTATION_PAGE}`);
    if (!Array.isArray(annotations) || annotations.length >= ANNOTATION_PAGE)
      return 'annotation-list-incomplete';
    if (!annotations.length || annotations.some(({ message }) => message !== NOT_ACQUIRED))
      return 'cancelled-for-another-reason';
  }
  return null;
}

/** Decide from fresh API records whether one finished attempt lost only its Mac. */
export async function selectUnassignedMacJob({ runId, attempt }, read) {
  if (!posInt(runId) || !posInt(attempt)) return skip('invalid-event');
  const run = await read(`actions/runs/${runId}`);
  const unsuitable = runProblem(run, { runId, attempt });
  if (unsuitable) return skip(unsuitable);

  const { total_count: total, jobs } = await read(
    `actions/runs/${runId}/attempts/${attempt}/jobs?per_page=100`,
  );
  if (!Array.isArray(jobs) || total !== jobs.length) return skip('job-list-incomplete');
  const missed = jobs.filter((job) => job.conclusion === 'cancelled' || neverStarted(job));
  if (!missed.length) return skip('no-unassigned-mac-job');
  // Another cancelled job means a time limit, or that a person or a newer run stopped this one.
  if (!missed.every((job) => maybeMissed(job, run))) return skip('cancelled-for-another-reason');
  // GitHub accepts one request for a run, and for several jobs that request repeats every failure.
  const kept = ({ conclusion, name }) =>
    ['success', 'skipped'].includes(conclusion) || VERDICT.test(name);
  if (missed.length > 1 && !jobs.every((job) => missed.includes(job) || kept(job)))
    return skip('several-missed-beside-a-failure');
  const problem = await unassignedProblem(missed, read);
  if (problem) return skip(problem);

  const reason = await outdated(run, read);
  if (reason) return skip(reason);
  const [{ id: jobId, name: job }, ...others] = missed;
  const alsoMissed = others.map(({ name }) => name);
  return { rerun: true, reason: 'mac-not-acquired', jobId, job, alsoMissed, path: run.path };
}

/**
 * Rerun one job, or all missed jobs of a run that holds no other failure. GitHub also repeats the jobs
 * that depend on them. It keeps every other result, the commit and the inputs of the run.
 */
export async function requestRerun({ runId, jobId, alsoMissed }, token, fetchImpl = fetch) {
  const target = alsoMissed.length ? `runs/${runId}/rerun-failed-jobs` : `jobs/${jobId}/rerun`;
  const response = await fetchImpl(`https://api.github.com/repos/${REPOSITORY}/actions/${target}`, {
    method: 'POST',
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
    },
    signal: AbortSignal.timeout(10_000),
  });
  // This request is not repeated: a lost answer may hide an accepted rerun.
  if (!response.ok) throw new Error(`GitHub API ${response.status} for ${target}`);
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
  if (decision.rerun) await requestRerun({ ...source, ...decision }, env.GITHUB_TOKEN);
  // One line for each finished run lets later measurements count reruns and what became of them.
  const record = JSON.stringify({ ...source, maxAttempts: MAX_ATTEMPTS, ...decision });
  console.log(`unassigned_mac_rerun ${record}`);
  if (decision.rerun && env.GITHUB_STEP_SUMMARY)
    appendFileSync(
      env.GITHUB_STEP_SUMMARY,
      `Requested attempt ${source.attempt + 1} of at most ${MAX_ATTEMPTS} for \`${[decision.job, ...decision.alsoMissed].join('`, `')}\`` +
        ` in run ${source.runId}, because GitHub assigned no Mac.\n`,
    );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await main(process.env);
