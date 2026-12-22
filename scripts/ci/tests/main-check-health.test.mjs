import assert from 'node:assert/strict';
import test from 'node:test';
import { NARROWABLE_CHECKS, resolveCheckScopes } from '../check-scope.mjs';
import { mainCheckHealth } from '../main-check-health.mjs';
import { MAX_RUNS_READ } from '../main-run-history.mjs';

const REPO = 'eunsoogi/orot';
const NAMES = Object.values(NARROWABLE_CHECKS);
const POLICY = NARROWABLE_CHECKS.policy;
const AUDIT = 'Policy test input audit';
const SWIFT = 'Lint / Swift';
const FORMAT = 'Format check';
const sha = (commit) => String(commit).padStart(40, '0');
const at = (minute) => new Date(Date.UTC(2026, 11, 22, 0, minute)).toISOString();
const skip = { [SWIFT]: 'skipped', [AUDIT]: 'skipped' };

/** Serve main runs like GitHub: newest first, filtered and cut to one page. */
function health(history, { names = NAMES, change = (value) => value } = {}) {
  const calls = [];
  const runs = history
    .map(({ id, commit = id, jobs = {}, end = id, ...run }) => ({
      event: 'push',
      status: 'completed',
      conclusion: Object.values(jobs).some((value) => !['success', 'skipped'].includes(value))
        ? 'failure'
        : 'success',
      run_attempt: 1,
      head_branch: 'main',
      head_sha: sha(commit),
      created_at: at(id),
      updated_at: at(end),
      repository: { full_name: REPO },
      head_repository: { full_name: REPO },
      ...run,
      id,
      results: jobs,
    }))
    .sort((left, right) => right.id - left.id);
  const fetchJson = async (path) => {
    calls.push(path);
    const url = new URL(path, 'https://api.github.com');
    const id = Number(/runs\/(\d+)\/jobs/.exec(path)?.[1]);
    if (id) {
      const run = runs.find((entry) => entry.id === id);
      const jobs = [...NAMES, AUDIT]
        .filter((name) => run.results[name] !== null)
        .map((name, index) => {
          const conclusion = run.results[name] ?? 'success';
          const pending = conclusion === 'pending';
          return {
            id: id * 100 + index,
            name,
            status: pending ? 'in_progress' : 'completed',
            conclusion: pending ? null : conclusion,
            completed_at: pending ? null : run.updated_at,
          };
        });
      return change({ total_count: jobs.length, jobs }, path);
    }
    const file = /workflows\/([^/]+)\//.exec(path)[1];
    const listed = runs
      .filter(
        (run) => !url.searchParams.has('event') || run.event === url.searchParams.get('event'),
      )
      .filter((run) => !url.searchParams.has('status') || run.status === 'completed')
      .map((run) => ({ ...run, path: `.github/workflows/${file}` }));
    const page = listed.slice(0, Number(url.searchParams.get('per_page')));
    return change({ total_count: listed.length, workflow_runs: page }, path);
  };
  const isAncestor = (older, newer) => older <= newer;
  return mainCheckHealth(names, { env: { GITHUB_REPOSITORY: REPO }, fetchJson, isAncestor }).then(
    (state) => ({ state, calls }),
  );
}
const pushes = (from, count, jobs = skip) =>
  Array.from({ length: count }, (_, index) => ({ id: from + index, jobs }));
const pass = { id: 1, event: 'schedule' };
const only = async (history, name, options) => (await health(history, options)).state[name];

test('a failure stays visible behind any number of runs that skipped the check', async () => {
  for (const count of [0, 9, 10, 11, 30]) {
    const failed = { id: 2, jobs: { [AUDIT]: 'failure', [SWIFT]: 'failure' } };
    const { state } = await health([pass, failed, ...pushes(3, count)]);
    assert.match(state[POLICY].reason, /^input-audit-missed-failure-recovery/, String(count));
    assert.equal(state[SWIFT].reason, 'missed-failure-recovery');
    assert.equal(state[SWIFT].failedRunId, 2);
    assert.equal(state[FORMAT].healthy, true);
  }
});

test('skipped runs keep a proven pass, with few requests', async () => {
  const { state, calls } = await health([pass, ...pushes(2, 30)]);
  for (const name of NAMES) assert.equal(state[name].healthy, true, name);
  assert.equal(state[SWIFT].latestSuccess.runId, 1);
  // Each workflow needs one list and no more than one spare batch of job lists.
  assert.ok(calls.length <= 2 * (1 + 32), String(calls.length));
  assert.equal((await health(pushes(1, 60, {}))).calls.length, 2 * (1 + 4));
  // Pushes and manual runs prove a check even before the first daily run.
  assert.equal(
    await only([{ id: 1, event: 'workflow_dispatch' }], SWIFT).then((x) => x.healthy),
    true,
  );
});

test('a check that needs too many runs is unavailable without affecting the others', async () => {
  const limit = MAX_RUNS_READ;
  assert.equal((await only([pass, ...pushes(2, limit - 1)], SWIFT)).healthy, true);
  for (const count of [limit, 150]) {
    const { state, calls } = await health([pass, ...pushes(2, count)]);
    assert.match(state[SWIFT].reason, /^recovery-check-unavailable \(needs more than 40/);
    assert.match(state[POLICY].reason, /^input-audit-recovery-check-unavailable/);
    assert.equal(state[FORMAT].healthy, true);
    assert.ok(calls.length <= 2 * (1 + limit));
  }
  const never = await only(pushes(1, 5), SWIFT);
  assert.equal(never.reason, 'recovery-check-unavailable (no result on main)');
  assert.equal((await only([], SWIFT)).healthy, false);
});

test('cut, reordered, foreign or failed responses are unavailable and name the cause', async () => {
  const history = [pass, ...pushes(2, 5)];
  const list = (edit) => (value, path) => (path.includes('/jobs?') ? value : edit(value));
  const jobs = (edit) => (value, path) => (path.includes('/jobs?') ? edit(value) : value);
  for (const [change, cause] of [
    [
      list((value) => ({ ...value, workflow_runs: value.workflow_runs.slice(1) })),
      'list is incomplete',
    ],
    [list(({ workflow_runs }) => ({ workflow_runs })), 'list is incomplete'],
    [
      list((value) => ({ ...value, workflow_runs: value.workflow_runs.toReversed() })),
      'out of order',
    ],
    [
      list((value) => {
        // A run that moves between reads appears twice and pushes another run out.
        const [first, , ...rest] = value.workflow_runs;
        return { ...value, workflow_runs: [first, first, ...rest] };
      }),
      'out of order',
    ],
    [jobs((value) => ({ ...value, total_count: 101 })), 'job list is incomplete'],
    [
      () => {
        throw new Error('GitHub API 503');
      },
      'GitHub API 503',
    ],
  ]) {
    const { state } = await health(history, { change });
    assert.equal(state[SWIFT].healthy, false, cause);
    assert.ok(state[SWIFT].reason.startsWith('recovery-check-unavailable ('), state[SWIFT].reason);
    assert.ok(state[SWIFT].reason.includes(cause), state[SWIFT].reason);
  }
  const foreign = { id: 9, head_repository: { full_name: 'other/orot' } };
  assert.equal((await only([pass, foreign], SWIFT)).healthy, false);
  assert.equal((await only([pass, { ...foreign, event: 'pull_request' }], SWIFT)).healthy, true);
  await assert.rejects(mainCheckHealth(NAMES, { env: {} }), /GITHUB_TOKEN/);
});

test('only a later main commit that passes heals a failed or cancelled check', async () => {
  for (const conclusion of ['failure', 'cancelled', 'timed_out']) {
    const failed = { id: 5, jobs: { [SWIFT]: conclusion } };
    const history = [pass, failed, ...pushes(6, 12)];
    assert.equal((await only(history, SWIFT)).reason, 'missed-failure-recovery', conclusion);
    for (const event of ['push', 'schedule', 'workflow_dispatch'])
      assert.equal((await only([...history, { id: 40, event }], SWIFT)).healthy, true, event);
  }
  // A cancelled run may end before it creates the job at all.
  const stopped = { id: 5, conclusion: 'cancelled', jobs: { [SWIFT]: null } };
  assert.equal((await only([pass, stopped], SWIFT)).failedConclusion, 'cancelled');
  // A failed policy check skips the audit that its commit needed.
  const gate = { id: 5, jobs: { [POLICY]: 'failure', [AUDIT]: 'skipped' } };
  assert.match((await only([pass, gate, ...pushes(6, 3)], POLICY)).reason, /^input-audit-missed/);
});

test('reruns, overlapping runs and late events cannot hide a failure', async () => {
  const failed = { id: 5, jobs: { [SWIFT]: 'failure' } };
  // Rerunning an older commit after the failure does not contain the failed commit.
  assert.equal((await only([{ ...pass, end: 50 }, failed], SWIFT)).healthy, false);
  // An older run that fails after the newest pass is read, whether rerun or still slow.
  const late = { ...failed, end: 50, run_attempt: 2 };
  assert.equal((await only([pass, late, { id: 9 }], SWIFT)).healthy, false);
  // An unfinished rerun hides its earlier result, while a first attempt has none yet.
  const running = { id: 5, status: 'in_progress', conclusion: null, jobs: { [SWIFT]: 'pending' } };
  assert.equal((await only([pass, running], SWIFT)).healthy, true);
  assert.equal((await only([pass, { ...running, run_attempt: 2 }], SWIFT)).healthy, false);
  assert.equal(
    (await only([pass, { ...running, jobs: { [SWIFT]: 'failure' } }], SWIFT)).healthy,
    false,
  );
  // Push events can arrive out of order, so a newer run may test a commit that lacks the failure.
  const older = { id: 7, commit: 4 };
  assert.equal((await only([pass, failed, older], SWIFT)).healthy, false);
  const contained = { id: 3, jobs: { [SWIFT]: 'failure' }, end: 6 };
  assert.equal((await only([pass, contained, failed, older], SWIFT)).healthy, false);
});

test('an unavailable check runs completely and shows the reason', async () => {
  const { state } = await health([pass, ...pushes(2, 60)]);
  const scopes = await resolveCheckScopes(['format', 'swift'], {
    eventName: 'pull_request',
    payload: {
      repository: { default_branch: 'main' },
      pull_request: { base: { ref: 'main', sha: sha(1) }, head: { sha: sha(2) } },
    },
    runDiff: () => 'M\0apps/mobile/src/App.tsx\0',
    readHealth: async () => state,
  });
  assert.equal(scopes.format.mode, 'affected');
  assert.deepEqual(scopes.swift, { mode: 'full', reason: state[SWIFT].reason });
});
