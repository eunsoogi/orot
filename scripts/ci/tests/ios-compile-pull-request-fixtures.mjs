import { git } from '../repository-files.mjs';
import {
  COMPILED_RECORD,
  REQUESTED_RECORD,
  SELECTION_JOB,
  inspectRun,
} from '../ios-compile-pull-request.mjs';
import {
  buildJob,
  commit,
  createRepo,
  gateJob,
  makeRun,
  now,
  ok,
  repo,
  steps,
} from './ios-compile-proof-fixtures.mjs';

export const KEY = 'c'.repeat(64);
export const OTHER_KEY = 'd'.repeat(64);
export const PR = 77;
export const BRANCH = 'work/example';
export const CURRENT_RUN = 900;
export const context = { pr: PR, branch: BRANCH, runId: CURRENT_RUN, key: KEY };

export const record = (prefix, { pr = PR, key = KEY } = {}) => ({
  ...ok,
  name: `${prefix} pr=${pr} fingerprint=${key}`,
});
const waiting = { status: 'queued', conclusion: null, runner_id: null, steps: [] };
const running = { status: 'in_progress', conclusion: null, steps: steps.slice(0, 1) };
export const mac = {
  waiting,
  running,
  success: {},
  failure: { conclusion: 'failure' },
  cancelled: { conclusion: 'cancelled' },
  timedOut: { conclusion: 'timed_out' },
  unallocated: { conclusion: 'cancelled', runner_id: 0, steps: [] },
  skipped: { conclusion: 'skipped', runner_id: null, steps: [] },
};

/**
 * One earlier run of the pull request with its jobs. `requested: null` is a run that asked for no
 * Mac; `build: null` is one whose compile job does not exist.
 */
export function pullRun({ run = {}, requested = {}, build = {}, compiled = {}, jobs, total } = {}) {
  const finished = (build?.status ?? 'completed') === 'completed';
  const passed = finished && (build?.conclusion ?? 'success') === 'success';
  const source = makeRun({
    id: 500,
    event: 'pull_request',
    head_branch: BRANCH,
    ...(finished ? {} : { status: 'in_progress', conclusion: null }),
    ...(finished && !passed ? { conclusion: 'failure' } : {}),
    ...run,
  });
  const identity = {
    run_id: source.id,
    run_attempt: source.run_attempt,
    head_sha: source.head_sha,
  };
  const selectionSteps = requested
    ? [requested.name ? requested : record(REQUESTED_RECORD, requested)]
    : [];
  const macSteps = compiled && passed ? [...steps, record(COMPILED_RECORD, compiled)] : steps;
  const list = jobs ?? [
    { ...ok, ...identity, name: SELECTION_JOB, steps: selectionSteps },
    ...(build ? [buildJob({ ...identity, steps: macSteps, ...build })] : []),
    ...(finished ? [gateJob(identity)] : []),
  ];
  return { run: source, jobs: list, total: total ?? list.length };
}

/** Answer the Actions endpoints from prepared runs and record what was asked. */
export function reader(entries, { current = {} } = {}) {
  const asked = [];
  const read = async (path) => {
    asked.push(path);
    if (path.startsWith('workflows/')) return { workflow_runs: entries.map(({ run }) => run) };
    const entry = entries.find(({ run }) => run.id === Number(path.split('/')[1]));
    if (!path.includes('/jobs')) return { ...entry.run, ...current };
    return { jobs: entry.jobs, total_count: entry.total };
  };
  return { asked, read };
}

export const inspect = (entry, options) =>
  inspectRun(entry.run, context, reader([entry], options).read, now);

/** A pull request in a real repository: `push` commits to the head, `advance` to the base. */
export function createPullRequest(t) {
  const { root, put, initial } = createRepo(t);
  const base = git(root, 'rev-parse', '--abbrev-ref', 'HEAD').trim();
  git(root, 'checkout', '-q', '-b', BRANCH);
  const on = (branch) => (files) => {
    git(root, 'checkout', '-q', branch);
    return put(files);
  };
  const push = on(BRANCH);
  const advance = on(base);
  /** Check out the merge result that GitHub would build and describe its event. */
  const merge = () => {
    const [target, head] = [base, BRANCH].map((name) => git(root, 'rev-parse', name).trim());
    git(root, 'checkout', '-q', '--detach', target);
    git(root, 'merge', '-q', '--no-ff', '-m', 'merge', head);
    const sha = git(root, 'rev-parse', 'HEAD').trim();
    const payload = {
      pull_request: {
        number: PR,
        base: { sha: target },
        head: { sha: head, ref: BRANCH, repo },
      },
    };
    const env = {
      GITHUB_EVENT_NAME: 'pull_request',
      GITHUB_REPOSITORY: repo.full_name,
      GITHUB_RUN_ATTEMPT: '1',
      GITHUB_RUN_ID: String(CURRENT_RUN),
      GITHUB_SHA: sha,
      GITHUB_TOKEN: 'token',
    };
    return { env, payload, cwd: root };
  };
  return { root, initial, push, advance, merge };
}

export { commit, now, repo };
