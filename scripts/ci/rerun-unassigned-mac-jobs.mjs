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
/** GitHub adds `The operation was canceled.` to many of these jobs, so that line alone says nothing. */
const TIME_LIMIT = /^The job has exceeded the maximum execution time of /;
const STOPPED_BY_OTHERS = /^(?:The run was canceled by |Canceling since )/;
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

const onlyMissedMac = (messages) =>
  messages.length > 0 && messages.every((message) => message === NOT_ACQUIRED);
const reachedTimeLimit = (messages) =>
  messages.some((message) => TIME_LIMIT.test(message)) &&
  !messages.some((message) => STOPPED_BY_OTHERS.test(message));

/** The annotation tells a missing Mac or a time limit from a stop by a person or by a newer push. */
async function annotationProblem(ids, expected, read) {
  for (const id of ids) {
    if (!posInt(id)) return 'cancelled-for-another-reason';
    const annotations = await read(`check-runs/${id}/annotations?per_page=${ANNOTATION_PAGE}`);
    if (!Array.isArray(annotations) || annotations.length >= ANNOTATION_PAGE)
      return 'annotation-list-incomplete';
    if (!expected(annotations.map(({ message }) => message))) return 'cancelled-for-another-reason';
  }
  return null;
}

async function readJobs(runId, attempt, read) {
  const { total_count: total, jobs } = await read(
    `actions/runs/${runId}/attempts/${attempt}/jobs?per_page=100`,
  );
  return Array.isArray(jobs) && total === jobs.length ? jobs : null;
}

/**
 * GitHub lists a job that an attempt did not repeat again in that attempt, with a new id and without
 * its annotations. They stay with the attempt in which the job ended. A repeated job has the same name
 * but other times. The copy of a job that never started gets the start of the new attempt and `null` as
 * its runner instead of 0, so only its end is compared. A copy whose origin is not found stands for
 * itself, has no annotation and is refused. So is one with several possible origins.
 */
function whereItEnded(job, earlierAttempts) {
  const missing = neverStarted(job);
  const keys = [
    'name',
    'conclusion',
    'completed_at',
    ...(missing ? [] : ['runner_id', 'started_at']),
  ];
  const same = (other) =>
    neverStarted(other) === missing && keys.every((key) => other[key] === job[key]);
  const [origins] = earlierAttempts.map((jobs) => jobs.filter(same)).filter(({ length }) => length);
  if (!origins) return job;
  return origins.length === 1 ? origins[0] : null;
}

async function readEarlierAttempts(run, read) {
  const attempts = [];
  for (let attempt = 1; attempt < run.run_attempt; attempt += 1) {
    const jobs = await readJobs(run.id, attempt, read);
    if (!jobs) return null;
    attempts.push(jobs);
  }
  return attempts;
}

/** Decide from fresh API records which jobs of one finished attempt lost only their Mac. */
export async function selectUnassignedMacJob({ runId, attempt }, read) {
  if (!posInt(runId) || !posInt(attempt)) return skip('invalid-event');
  const run = await read(`actions/runs/${runId}`);
  const unsuitable = runProblem(run, { runId, attempt });
  if (unsuitable) return skip(unsuitable);

  const jobs = await readJobs(runId, attempt, read);
  if (!jobs) return skip('job-list-incomplete');
  const stopped = jobs.filter((job) => job.conclusion === 'cancelled' || neverStarted(job));
  if (!stopped.length) return skip('no-unassigned-mac-job');
  const missed = stopped.filter((job) => maybeMissed(job, run));
  const others = stopped.filter((job) => !missed.includes(job));
  const integration = run.path === INTEGRATION_WORKFLOW;
  // Only Integration Test has several Mac jobs, so only there may others have reached a time limit.
  // Otherwise another cancelled job means that a person or a newer run may have stopped this one.
  if (!missed.length || others.some((job) => !integration || !job.runner_id))
    return skip('cancelled-for-another-reason');
  // GitHub accepts one request for a run, and for several jobs that request repeats every failure.
  const kept = ({ conclusion, name }) =>
    ['success', 'skipped'].includes(conclusion) || VERDICT.test(name);
  const together = jobs.every((job) => missed.includes(job) || kept(job));
  if (missed.length > 1 && !together && !integration)
    return skip('several-missed-beside-a-failure');
  const earlierAttempts = integration ? await readEarlierAttempts(run, read) : [];
  if (!earlierAttempts) return skip('job-list-incomplete');
  const ids = (list) => list.map((job) => whereItEnded(job, earlierAttempts)?.id);
  const problem =
    (await annotationProblem(ids(missed), onlyMissedMac, read)) ??
    (await annotationProblem(ids(others), reachedTimeLimit, read));
  if (problem) return skip(problem);

  const reason = await outdated(run, read);
  if (reason) return skip(reason);
  // Beside a time limit or a failure, one job is repeated per attempt, and the end of that attempt
  // decides about the next one. The job queued first goes first, so all share the limit of the run.
  const queuedAt = (job) => Date.parse(whereItEnded(job, earlierAttempts).started_at);
  if (!together) missed.sort((a, b) => queuedAt(a) - queuedAt(b));
  const [{ id: jobId, name: job }, ...rest] = missed;
  const names = rest.map(({ name }) => name);
  const decision = { rerun: true, reason: 'mac-not-acquired', jobId, job, path: run.path };
  if (together || !names.length) return { ...decision, alsoMissed: names };
  return { ...decision, alsoMissed: [], stillMissed: names };
}

/**
 * Rerun one job, or all missed jobs of a run that holds no other failure. GitHub also repeats the jobs
 * that depend on them, also those that passed or reached their time limit. So no test job may wait for
 * a job whose result it does not use. It keeps every other result, the commit and the inputs of the run.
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
