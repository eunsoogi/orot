import { IOS_COMPILE_WORKFLOW } from './ios-compile-inputs.mjs';
import {
  FINGERPRINT_VERSION,
  MAX_PROOF_AGE_MS,
  REAL_COMPILE_JOB,
  REPOSITORY,
  SHA,
  WORKFLOW_ID,
  fingerprint,
  isRealCompile,
  miss,
  ok,
  posInt,
  reusePolicy,
  same,
} from './ios-compile-proof.mjs';
import { createGithubFetcher } from './main-run-history.mjs';
import { git } from './repository-files.mjs';

/**
 * Reuse inside one pull request: a push whose merge tree has the compile inputs of an earlier real
 * compile accepts that compile, or waits for it while it is unfinished. Main keeps its own rules in
 * ios-compile-proof.mjs. Every doubt here ends in a compile, never in a pass.
 */

export const SELECTION_JOB = 'Select iOS compile scope';
// ios-compile.yml writes these step names. The jobs API shows them before any artifact could exist,
// and only for the exact run, attempt and job that wrote them.
export const REQUESTED_RECORD = 'Requested iOS compile inputs';
export const COMPILED_RECORD = 'Compiled iOS inputs';
const RECORD = /^ pr=([1-9]\d*) fingerprint=([a-f0-9]{64})$/;
const MAX_RUNS_READ = 20;
const UNFINISHED = new Set(['queued', 'in_progress', 'waiting', 'requested', 'pending']);
// Each poll takes two of the 1,000 API requests an hour that all jobs of the repository share.
const POLL_MS = 60_000;
// One Mac may take over half an hour to be assigned and its job may run for 40 minutes.
const MAX_WAIT_MS = 120 * 60_000;
// One failed request must not give up a compile that is already running.
const MAX_READ_FAILURES = 5;

/** Read a record step: absent when the job wrote none, null when it cannot be trusted. */
function readRecord(job, prefix) {
  const steps = (job.steps ?? []).filter(
    (step) => step.name?.startsWith(prefix) && step.conclusion !== 'skipped',
  );
  if (!steps.length) return { absent: true };
  const match =
    steps.length === 1 && ok(steps[0]) && RECORD.exec(steps[0].name.slice(prefix.length));
  return match ? { pr: Number(match[1]), key: match[2] } : null;
}

/** The merge commit GitHub checked out and the identity that its evidence must share. */
export function pullRequestContext(env, payload, { cwd = process.cwd() } = {}) {
  const pull = payload?.pull_request;
  if (env.GITHUB_EVENT_NAME !== 'pull_request') return miss('non-pull-request-event');
  if (env.GITHUB_REPOSITORY !== REPOSITORY) return miss('wrong-repository');
  if (pull?.head?.repo?.full_name !== REPOSITORY || pull.head.repo.fork === true)
    return miss('fork-pull-request');
  if (!posInt(pull.number) || !pull.head.ref || !SHA.test(pull.head.sha ?? ''))
    return miss('invalid-pull-request-payload');
  try {
    // The compiled tree is the merge result, so its second parent must be this event's head.
    // The raw commit keeps its parents in the Mac job's shallow checkout, where a walk does not.
    const merge = git(cwd, 'rev-parse', 'HEAD').trim();
    const [header] = git(cwd, 'cat-file', 'commit', merge).split('\n\n');
    const parents = [...header.matchAll(/^parent ([a-f0-9]{40})$/gm)].map((match) => match[1]);
    if (merge !== env.GITHUB_SHA || parents.length !== 2 || parents[1] !== pull.head.sha)
      return miss('git-history-mismatch');
    const key = fingerprint(merge, { cwd });
    return { pr: pull.number, branch: pull.head.ref, runId: Number(env.GITHUB_RUN_ID), merge, key };
  } catch {
    return miss('compile-inputs-unavailable');
  }
}

/** Reasons to compile without looking at earlier runs. A rerun is the way to force one compile. */
export function pullRequestReusePolicy(env) {
  if (env.GITHUB_RUN_ATTEMPT !== '1') return 'rerun-attempt';
  const policy = reusePolicy(env.IOS_COMPILE_REUSE);
  if (!policy.enabled) return policy.reason;
  if (!env.GITHUB_TOKEN) return 'missing-token';
  return posInt(Number(env.GITHUB_RUN_ID)) ? null : 'missing-run-id';
}

export function trustedPullRequestRun(run, { branch, runId }, now) {
  const age = now - Date.parse(run?.created_at ?? '');
  return (
    run?.repository?.full_name === REPOSITORY &&
    run.head_repository?.full_name === REPOSITORY &&
    run.head_repository.fork !== true &&
    run.event === 'pull_request' &&
    run.head_branch === branch &&
    run.workflow_id === WORKFLOW_ID &&
    run.path === IOS_COMPILE_WORKFLOW &&
    SHA.test(run.head_sha ?? '') &&
    posInt(run.id) &&
    run.id < runId &&
    posInt(run.run_attempt) &&
    age >= 0 &&
    age < MAX_PROOF_AGE_MS
  );
}

/**
 * Say what one earlier run proves about this pull request's inputs:
 * `unrelated` requested no compile of this pull request, `different` compiled other inputs,
 * `unfinished` and `success` have identical inputs, and anything else is a reason to compile.
 */
export async function inspectRun(run, context, read, now) {
  const { jobs, total_count: total } = await read(
    `runs/${run.id}/attempts/${run.run_attempt}/jobs?per_page=100`,
  );
  if (!Array.isArray(jobs) || total !== jobs.length) return 'unreadable-evidence';
  const only = (name) => {
    const named = jobs.filter((job) => job.name === name);
    return named.length === 1 && same(named[0], run, run.head_sha) ? named[0] : null;
  };
  const selection = only(SELECTION_JOB);
  if (!selection) return 'unreadable-evidence';
  // The compile job needs a successful selection, so an unfinished or cancelled one requested no Mac.
  // Its record step has not run and still shows the unevaluated name.
  if (!ok(selection)) return 'unrelated';
  const requested = readRecord(selection, REQUESTED_RECORD);
  if (!requested) return 'malformed-evidence';
  if (requested.absent || requested.pr !== context.pr) return 'unrelated';
  if (requested.key !== context.key) return 'different';

  const build = only(REAL_COMPILE_JOB);
  if (!build) return 'missing-compile';
  if (UNFINISHED.has(build.status))
    return run.status === 'completed' ? 'missing-compile' : 'unfinished';
  if (!ok(build)) return `compile-${build.conclusion ?? 'unknown'}`;
  const compiled = readRecord(build, COMPILED_RECORD);
  if (compiled?.pr !== context.pr || compiled.key !== context.key) return 'unproven-inputs';
  if (!isRealCompile(build, run, run.head_sha)) return 'unproven-compile';
  // The run may still be reporting its own check, but it must not have failed or been replaced.
  const current = await read(`runs/${run.id}`);
  const valid =
    current.id === run.id &&
    current.run_attempt === run.run_attempt &&
    current.head_sha === run.head_sha &&
    trustedPullRequestRun(current, context, now) &&
    (ok(current) || (UNFINISHED.has(current.status) && current.conclusion == null));
  return valid ? 'success' : 'run-not-successful';
}

const identify = (run) => ({ runId: run.id, attempt: run.run_attempt, source: run.head_sha });

/** Read this repository's Actions API with the job token. */
export const actionsReader = (env) => {
  const read = createGithubFetcher(env.GITHUB_TOKEN);
  return (path) => read(`repos/${REPOSITORY}/actions/${path}`);
};

/** List this branch's trusted earlier runs, newest first. */
export async function listPullRequestRuns(context, read, now) {
  const branch = encodeURIComponent(context.branch);
  const { workflow_runs: runs } = await read(
    `workflows/${WORKFLOW_ID}/runs?event=pull_request&branch=${branch}&per_page=100`,
  );
  if (!Array.isArray(runs)) throw new Error('Actions run list invalid');
  return runs
    .filter((run) => trustedPullRequestRun(run, context, now))
    .sort((left, right) => right.id - left.id);
}

/** An outdated compile can be left only in a run that has not finished. */
export const hasUnfinishedRun = (runs, acceptedId) =>
  runs.some((run) => run.status !== 'completed' && run.id !== acceptedId);

/** The newest compile with identical inputs decides; an older success never hides its failure. */
export async function findPullRequestCompile(context, runs, read, now) {
  let replaced = false;
  for (const run of runs.slice(0, MAX_RUNS_READ)) {
    const state = await inspectRun(run, context, read, now);
    if (state === 'unrelated') continue;
    if (state === 'different') {
      replaced = true;
      continue;
    }
    if (state === 'success')
      return { reuse: true, reason: 'verified-pull-request-compile', ...identify(run) };
    // A newer push with other inputs is already cancelling this compile.
    if (state === 'unfinished' && !replaced)
      return { reuse: false, reason: 'identical-compile-unfinished', awaited: identify(run) };
    return miss(state === 'unfinished' ? 'identical-compile-replaced' : state);
  }
  return miss(runs.length > MAX_RUNS_READ ? 'too-many-runs' : 'no-identical-compile');
}

/** Wait for one unfinished compile. Only its own verified success is accepted. */
export async function awaitPullRequestCompile(context, awaited, read, options = {}) {
  const {
    clock = Date.now,
    sleep = (ms) => new Promise((done) => setTimeout(done, ms)),
    log = console.log,
  } = options;
  const deadline = clock() + MAX_WAIT_MS;
  let failures = 0;
  while (clock() < deadline) {
    let state;
    try {
      const run = await read(`runs/${awaited.runId}`);
      if (run.id !== awaited.runId || run.run_attempt !== awaited.attempt)
        return miss('awaited-attempt-replaced');
      if (run.head_sha !== awaited.source || !trustedPullRequestRun(run, context, clock()))
        return miss('awaited-run-untrusted');
      state = await inspectRun(run, context, read, clock());
      failures = 0;
    } catch {
      failures += 1;
      if (failures >= MAX_READ_FAILURES) return miss('awaited-compile-unreadable');
      state = 'unreadable, retrying';
    }
    log(`iOS compile waiting run=${awaited.runId} attempt=${awaited.attempt} state=${state}`);
    if (state === 'success')
      return { reuse: true, reason: 'awaited-pull-request-compile', ...awaited };
    if (state !== 'unfinished' && failures === 0) return miss(`awaited-${state}`);
    await sleep(POLL_MS);
  }
  return miss('awaited-compile-timeout');
}

/** Decide for the selection job; `uncertain` names why this selection may only list the runs. */
export async function lookUpPullRequest(
  env,
  payload,
  { cwd, uncertain, read = actionsReader(env) } = {},
) {
  const context = pullRequestContext(env, payload, { cwd });
  if (!context.key) return { context, decision: context, runs: null };
  console.log(
    `iOS compile fingerprint=${context.key} version=${FINGERPRINT_VERSION} pr=${context.pr} merge=${context.merge}`,
  );
  const refused = pullRequestReusePolicy(env);
  if (refused) return { context, decision: miss(refused), runs: null };
  try {
    const now = Date.now();
    const runs = await listPullRequestRuns(context, read, now);
    const decision = uncertain
      ? miss(uncertain)
      : await findPullRequestCompile(context, runs, read, now);
    return { context, decision, runs };
  } catch {
    return { context, decision: miss('unavailable-compile-proof'), runs: null };
  }
}
