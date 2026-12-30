import assert from 'node:assert/strict';
import test from 'node:test';
import { checkMainHostRecovery } from '../swift-host-recovery.mjs';
import { resolveHostDecision } from '../swift-host-selection.mjs';

const REPO = 'eunsoogi/orot';
const HOST = 'Swift host regressions';
const JOB_NAMES = {
  'unit-test.yml': HOST,
  'e2e-test.yml': `Test / ${HOST}`,
  'release.yml': `Release / ${HOST}`,
};
const sha = (commit) => String(commit).padStart(40, '0');
const at = (minute) => new Date(Date.UTC(2026, 11, 22, 0, minute)).toISOString();

/** Serve main runs of the three trusted workflows like GitHub: newest first, cut to one page. */
async function recover(history, { change = (value) => value } = {}) {
  const calls = [];
  const runs = history
    .map(({ id, workflow = 'unit-test.yml', host = 'skipped', commit = id, end = id, ...run }) => ({
      event: 'push',
      status: 'completed',
      conclusion: ['success', 'skipped'].includes(host) ? 'success' : 'failure',
      run_attempt: 1,
      head_branch: 'main',
      head_sha: sha(commit),
      created_at: at(id),
      updated_at: at(end),
      repository: { full_name: REPO },
      head_repository: { full_name: REPO, fork: false },
      ...run,
      id,
      path: `.github/workflows/${workflow}`,
      host,
    }))
    .sort((left, right) => right.id - left.id);
  const fetchJson = async (path) => {
    calls.push(path);
    const url = new URL(path, 'https://api.github.com');
    const id = Number(/runs\/(\d+)\/jobs/.exec(path)?.[1]);
    if (id) {
      const run = runs.find((entry) => entry.id === id);
      const file = run.path.split('/').at(-1);
      const pending = run.host === 'pending';
      const host = {
        id: id * 10,
        name: JOB_NAMES[file],
        status: pending ? 'in_progress' : 'completed',
        conclusion: pending ? null : run.host,
        started_at: run.created_at,
        completed_at: pending ? null : run.updated_at,
      };
      const other = { ...host, id: id * 10 + 1, name: 'Other job', conclusion: 'success' };
      const jobs = run.host === null ? [other] : [other, host];
      return change({ total_count: jobs.length, jobs }, path);
    }
    const file = /workflows\/([^/]+)\//.exec(path)[1];
    const status = url.searchParams.get('status');
    const listed = runs
      .filter((run) => run.path.endsWith(`/${file}`))
      .filter((run) => !status || run.status === status);
    const page = listed.slice(0, Number(url.searchParams.get('per_page')));
    return change({ total_count: listed.length, workflow_runs: page }, path);
  };
  const state = await checkMainHostRecovery({
    env: { GITHUB_REPOSITORY: REPO },
    fetchJson,
    isAncestor: (older, newer) => older <= newer,
  });
  return { state, calls };
}

const only = async (history, options) => (await recover(history, options)).state;
const skips = (from, count, run = {}) =>
  Array.from({ length: count }, (_, index) => ({ id: from + index, ...run }));
const nightly = { id: 1, workflow: 'e2e-test.yml', event: 'schedule', host: 'success' };
const failed = { id: 2, host: 'failure' };
const dispatch = { workflow: 'e2e-test.yml', event: 'workflow_dispatch' };

for (const count of [0, 4, 5, 6, 30])
  test(`a failure followed by ${count} pushes that skip the host requests the check`, async () => {
    const state = await only([nightly, failed, ...skips(3, count)]);
    assert.equal(state.healthy, false);
    assert.equal(state.reason, 'missed-failure-recovery');
    assert.equal(state.failedRunId, 2);
  });

test('a history without gaps still allows the host to be skipped, with few requests', async () => {
  const { state, calls } = await recover([nightly, ...skips(2, 3)]);
  assert.equal(state.healthy, true);
  assert.equal(state.latestSuccess.runId, 1);
  // One list for each trusted workflow and one batch of job lists.
  assert.ok(calls.length <= 3 + 4, String(calls.length));
  const decision = await resolveHostDecision(
    { all: false, reason: 'matched-paths', paths: ['docs/guide.md'] },
    { complete: () => true, checkRecovery: async () => state },
  );
  assert.deepEqual([decision.run, decision.reason], [false, 'unchanged']);
  // A long stretch that skips the host is still proven when every run in it was read.
  assert.equal((await only([nightly, ...skips(2, 30)])).healthy, true);
  // A later main commit that passes in any trusted workflow heals the failure.
  for (const run of [{ host: 'success' }, { ...nightly }, { ...dispatch, host: 'success' }])
    assert.equal((await only([nightly, failed, ...skips(3, 9), { ...run, id: 40 }])).healthy, true);
});

test('a gap in one workflow is not closed by a result in another', async () => {
  // Manual E2E runs that skip the host must not hide the nightly failure before them.
  const pushed = { id: 1, host: 'success' };
  const hidden = { ...nightly, id: 2, host: 'failure' };
  assert.equal((await only([pushed, hidden, ...skips(3, 6, dispatch)])).failedRunId, 2);
  // Pull requests from a fork's main fill the list, so the push that failed since is not in it.
  const foreign = skips(3, 100, { event: 'pull_request', head_repository: { full_name: 'a/b' } });
  const cut = await only([nightly, failed, ...foreign]);
  assert.match(cut.reason, /^recovery-check-unavailable \(needs main runs older than/);
  assert.equal((await only([nightly, ...foreign.slice(1)])).healthy, true);
});

test('late reruns, manual runs and scheduled runs cannot hide a failure', async () => {
  // An older run that fails after the newest pass is read, however many pushes follow it.
  const late = { ...failed, end: 90, run_attempt: 2 };
  assert.equal((await only([late, { id: 9, host: 'success' }, ...skips(10, 6)])).failedRunId, 2);
  // Rerunning an older commit does not prove the failed commit.
  const rerun = { ...nightly, end: 90, run_attempt: 2 };
  assert.equal((await only([rerun, failed, ...skips(3, 6)])).healthy, false);
  // An unfinished rerun hides the result it replaces, while a first attempt has none yet.
  const running = { id: 5, status: 'in_progress', conclusion: null, host: 'pending' };
  assert.equal((await only([nightly, running])).healthy, true);
  assert.equal((await only([nightly, { ...running, run_attempt: 2 }])).healthy, false);
  // A cancelled run may end before it creates the job.
  const stopped = { id: 5, conclusion: 'cancelled', host: null };
  assert.equal((await only([nightly, stopped])).healthy, false);
  // The daily run of either workflow shows a failure in the same way.
  const daily = { workflow: 'unit-test.yml' };
  for (const change of [
    { event: 'schedule' },
    { event: 'workflow_dispatch' },
    { ...daily, event: 'schedule' },
  ]) {
    const run = { ...nightly, id: 2, ...change, host: 'failure' };
    assert.equal((await only([{ id: 1, host: 'success' }, run, ...skips(3, 6)])).failedRunId, 2);
  }
});

test('unknown history requests the check and shows the reason', async () => {
  const list = (edit) => (value, path) => (path.includes('/jobs?') ? value : edit(value));
  const jobs = (edit) => (value, path) => (path.includes('/jobs?') ? edit(value) : value);
  const outage = () => {
    throw new Error('GitHub API 503');
  };
  const history = [nightly, ...skips(2, 5)];
  for (const [runs, change, cause] of [
    [[nightly, ...skips(2, 60)], undefined, /needs more than \d+ main runs/],
    [skips(1, 5), undefined, /no result on main/],
    [
      history,
      list((value) => ({ ...value, workflow_runs: value.workflow_runs.slice(1) })),
      /incomplete/,
    ],
    [history, list(({ workflow_runs }) => ({ workflow_runs })), /incomplete/],
    [
      history,
      list((value) => ({ ...value, workflow_runs: value.workflow_runs.toReversed() })),
      /out of order/,
    ],
    [history, jobs((value) => ({ ...value, total_count: 101 })), /incomplete/],
    [history, list(outage), /GitHub API 503/],
    [history, jobs(outage), /GitHub API 503/],
    // One unreadable workflow is enough, even when the others prove a pass.
    [history, (value, path) => (path.includes('release.yml') ? outage() : value), /GitHub API 503/],
  ]) {
    const { state, calls } = await recover(runs, { change });
    assert.equal(state.healthy, false, String(cause));
    assert.match(state.reason, /^recovery-check-unavailable \(/);
    assert.match(state.reason, cause);
    assert.ok(calls.length <= 3 + 40, String(calls.length));
  }
});
