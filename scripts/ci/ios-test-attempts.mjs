import { appendFileSync } from 'node:fs';
import { artifactAttempt } from './ios-run-artifact.mjs';
import { iosTestExecutionPlan } from './ios-test-execution-plan.mjs';
import { readIosWorkflowTiming, requestJson } from './ios-test-run-actions-api.mjs';
import { NOT_ACQUIRED } from './rerun-unassigned-mac-jobs.mjs';

/** How GitHub shows the jobs of each caller. A nested workflow puts the names of its callers first. */
export const JOB_PREFIXES = Object.freeze({
  full: '',
  candidate: 'candidate / Test / Candidate focused / ',
  authentication: 'Test / Keychain authentication / ',
});
const TIME_LIMIT = 'exceeded the maximum execution time';

/** Pair every selected test job with the attempt that built its products. */
export function builtTestJobs(scope, needs, cohorts, env = process.env) {
  const prefix = JOB_PREFIXES[scope];
  if (prefix === undefined) throw new Error(`Unknown test scope: ${scope}`);
  const plan = cohorts.length ? iosTestExecutionPlan(cohorts) : [];
  const producer = ({ configuration }) =>
    scope === 'full' ? `${configuration.toLowerCase()}_products` : 'products';
  // Two cohorts can share one job.
  const jobs = [...new Map(plan.map((entry) => ['Test / ' + entry.name, producer(entry)]))];
  if (scope === 'full') jobs.push(['Test / OAuth', 'oauth_products']);
  else if (!cohorts.length) jobs.push(['Test / Selection', 'products']);
  return jobs.flatMap(([name, job]) => {
    const artifact = needs[job]?.outputs?.artifact_name;
    return artifact ? [{ name: prefix + name, build: Number(artifactAttempt(artifact, env)) }] : [];
  });
}

const started = (job) => Boolean(job.runner_id) || job.steps?.length > 0;

async function outcome(job, readAnnotations) {
  if (job.conclusion === 'success') return 'passed';
  if (job.conclusion === 'skipped') return 'did not run';
  if (job.conclusion === 'failure' && started(job)) return 'real failure';
  let messages;
  try {
    messages = (await readAnnotations(job.id)).map(({ message }) => message);
  } catch {
    return 'did not finish, and its reason could not be read';
  }
  if (!started(job) && messages.includes(NOT_ACQUIRED)) return 'no Mac';
  return messages.some((message) => message?.includes(TIME_LIMIT)) ? 'time limit' : 'cancelled';
}

/**
 * Name the test jobs that ran in a later attempt than their build. A later attempt also lists every
 * job that was not repeated, with a new id but its old start, so only a new start is a new execution.
 */
export async function laterTestJobs(pairs, attempts, readAnnotations) {
  const later = [];
  for (const { name, build } of pairs) {
    const runs = [];
    for (const { attempt, jobs } of attempts) {
      const job = jobs.find((candidate) => candidate.name === name);
      const { started_at: start, runner_id: runner } = runs.at(-1)?.job ?? {};
      if (job && (!runs.length || job.started_at !== start || job.runner_id !== runner))
        runs.push({ attempt, job });
    }
    const last = runs.pop();
    // Without a Mac this job has no result that could come from a later attempt.
    if (!last || last.attempt <= build || !started(last.job)) continue;
    const earlier = [];
    for (const { attempt, job } of runs)
      if (attempt >= build) earlier.push({ attempt, outcome: await outcome(job, readAnnotations) });
    later.push({ name, attempt: last.attempt, build, earlier });
  }
  return later;
}

export function renderLaterTestJobs(later) {
  if (!later.length) return '';
  const rows = later.map(({ name, attempt, build, earlier }) => {
    const history = earlier.map((run) => `attempt ${run.attempt}: ${run.outcome}`).join(', ');
    return `| ${name} | attempt ${attempt} | attempt ${build} | ${history || 'did not run'} |`;
  });
  return [
    '### Test results from a later attempt than their build',
    '',
    'For information only. It changes no result.',
    '',
    '| Test job | Test run | Build | Same job before |',
    '| --- | --- | --- | --- |',
    ...rows,
    '',
    '',
  ].join('\n');
}

/** Read the attempts of this run, or nothing when every build belongs to the current attempt. */
export async function describeTestAttempts({ scope, needs, cohorts, env, fetchImpl = fetch }) {
  const current = Number(env.GITHUB_RUN_ATTEMPT);
  const pairs = builtTestJobs(scope, needs, cohorts, env);
  const first = Math.min(...pairs.map(({ build }) => build));
  if (!(first < current)) return '';
  const api = env.GITHUB_API_URL ?? 'https://api.github.com';
  const attempts = [];
  for (let attempt = first; attempt <= current; attempt += 1) {
    const { available, reason, jobs } = await readIosWorkflowTiming({
      repository: env.GITHUB_REPOSITORY,
      runId: env.GITHUB_RUN_ID,
      attempt,
      sourceSha: env.GITHUB_SHA,
      token: env.GITHUB_TOKEN,
      apiUrl: api,
      fetchImpl,
    });
    if (!available)
      return (
        `A build of attempt ${first} was used in attempt ${current}, but the earlier test jobs ` +
        `could not be read: ${reason}. This changes no result.\n\n`
      );
    attempts.push({ attempt, jobs });
  }
  const readAnnotations = (id) =>
    requestJson(
      `${api}/repos/${env.GITHUB_REPOSITORY}/check-runs/${id}/annotations?per_page=50`,
      env.GITHUB_TOKEN,
      fetchImpl,
    );
  return renderLaterTestJobs(await laterTestJobs(pairs, attempts, readAnnotations));
}

if (process.argv[1]?.endsWith('/ios-test-attempts.mjs')) {
  const { OROT_TEST_JOBS, OROT_TEST_COHORTS, OROT_TEST_CANDIDATE, OROT_TEST_PRODUCTS } =
    process.env;
  const needs = JSON.parse(OROT_TEST_JOBS);
  // The caller of a focused run can pass products that another job of the run built.
  if (OROT_TEST_PRODUCTS) needs.products = { outputs: { artifact_name: OROT_TEST_PRODUCTS } };
  // Only the focused workflow has one build, and there its own selection names the cohorts.
  const focused = Object.hasOwn(needs, 'products');
  const cohorts = focused ? needs.selection?.outputs?.cohorts : OROT_TEST_COHORTS;
  const text = await describeTestAttempts({
    scope: !focused ? 'full' : OROT_TEST_CANDIDATE === 'true' ? 'candidate' : 'authentication',
    needs,
    cohorts: JSON.parse(cohorts || '[]'),
    env: process.env,
  });
  if (text && process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
  console.log(text || 'IOS_TEST_ATTEMPTS every test job ran in the attempt of its build');
}
