import assert from 'node:assert/strict';
import test from 'node:test';
import {
  COMPILED_RECORD,
  REQUESTED_RECORD,
  findPullRequestCompile,
  hasUnfinishedRun,
  listPullRequestRuns,
} from '../ios-compile-pull-request.mjs';
import { iso, miss, steps } from './ios-compile-proof-fixtures.mjs';
import {
  BRANCH,
  CURRENT_RUN,
  OTHER_KEY,
  context,
  inspect,
  mac,
  now,
  pullRun,
  reader,
  record,
  repo,
} from './ios-compile-pull-request-fixtures.mjs';

const at = (id, entry = {}) => pullRun({ ...entry, run: { id, ...entry.run } });
async function find(entries) {
  const { read, asked } = reader(entries);
  const runs = await listPullRequestRuns(context, read, now);
  return { decision: await findPullRequestCompile(context, runs, read, now), asked };
}

test('a real successful compile of identical inputs is accepted with its commit, run and attempt', async () => {
  const entry = at(500, { run: { run_attempt: 3 } });
  const { decision, asked } = await find([entry]);
  assert.equal(asked[1], 'runs/500/attempts/3/jobs?per_page=100');
  assert.deepEqual(decision, {
    reuse: true,
    reason: 'verified-pull-request-compile',
    runId: 500,
    attempt: 3,
    source: entry.run.head_sha,
  });
});

test('a finished compile is accepted while its run still reports the required check', async () => {
  const run = { status: 'in_progress', conclusion: null };
  assert.equal(await inspect(pullRun({ run })), 'success');
});

test('evidence of another pull request, workflow, fork, branch, event or day is not listed', async () => {
  const fork = { full_name: 'someone/orot', fork: true };
  const foreign = {
    'fork repository': { head_repository: fork },
    'another owner without a fork flag': { head_repository: { ...fork, fork: false } },
    'fork flag': { head_repository: { ...repo, fork: true } },
    'other repository': { repository: { full_name: 'someone/orot' } },
    'other workflow': { workflow_id: 1 },
    'other workflow file': { path: '.github/workflows/unit-test.yml' },
    'other branch': { head_branch: 'work/other' },
    'main push': { event: 'push' },
    'manual run': { event: 'workflow_dispatch' },
    expired: { created_at: iso(-86400000) },
    'future date': { created_at: iso(60000) },
    'missing date': { created_at: undefined },
    'the current run': { id: CURRENT_RUN },
    'a later run': { id: CURRENT_RUN + 1 },
    'missing attempt': { run_attempt: null },
    'invalid commit': { head_sha: 'main' },
  };
  for (const [name, run] of Object.entries(foreign)) {
    const { decision, asked } = await find([pullRun({ run })]);
    assert.deepEqual(decision, miss('no-identical-compile'), name);
    assert.equal(asked.length, 1, name);
  }
});

test('the run list is limited to this branch and pull request events', async () => {
  const { read, asked } = reader([]);
  await listPullRequestRuns({ ...context, branch: 'work/a&b' }, read, now);
  assert.match(asked[0], /^workflows\/454396073\/runs\?event=pull_request&branch=work%2Fa%26b&/);
});

test('a reused branch, a reused result and a push without native inputs prove nothing', async () => {
  const unrelated = {
    'another pull request of the same branch': { requested: { pr: 78 }, compiled: { pr: 78 } },
    'an earlier reused result': { requested: null, build: mac.skipped },
    'a skipped record': {
      requested: { ...record(REQUESTED_RECORD), conclusion: 'skipped' },
      build: mac.skipped,
    },
  };
  for (const [name, entry] of Object.entries(unrelated)) {
    assert.equal(await inspect(pullRun(entry)), 'unrelated', name);
    assert.deepEqual((await find([pullRun(entry)])).decision, miss('no-identical-compile'), name);
  }
});

test('a push that was still waiting itself does not hide the compile it waited for', async () => {
  const compile = pullRun({ build: mac.waiting });
  const name =
    REQUESTED_RECORD + ' pr=${{ github.event.pull_request.number }} fingerprint=${{ a }}';
  const { run, jobs } = at(600, { build: null });
  for (const [status, conclusion] of [
    ['in_progress', null],
    ['completed', 'cancelled'],
  ]) {
    const selection = {
      ...jobs[0],
      status,
      conclusion,
      steps: [{ name, status: 'pending', conclusion: null }],
    };
    const waited = { run, jobs: [selection], total: 1 };
    assert.equal((await find([compile, waited])).decision.awaited?.runId, 500, status);
  }
});

test('a compile that did not succeed never becomes a pass', async () => {
  const states = {
    failure: 'compile-failure',
    timedOut: 'compile-timed_out',
    cancelled: 'compile-cancelled',
    unallocated: 'compile-cancelled',
    skipped: 'compile-skipped',
  };
  for (const [state, reason] of Object.entries(states))
    assert.deepEqual((await find([pullRun({ build: mac[state] })])).decision, miss(reason), state);
});

test('malformed, missing or contradictory evidence compiles', async () => {
  const entry = pullRun();
  const [selection, build, gate] = entry.jobs;
  const cases = {
    'record with other text': [{ requested: { ...record(REQUESTED_RECORD, { key: 'short' }) } }],
    'failed record': [{ requested: { ...record(REQUESTED_RECORD), conclusion: 'failure' } }],
    'two records': [
      {
        jobs: [
          { ...selection, steps: [record(REQUESTED_RECORD), record(REQUESTED_RECORD)] },
          build,
        ],
      },
    ],
    'no selection job': [{ jobs: [build, gate] }],
    'two selection jobs': [{ jobs: [selection, selection, build] }],
    'no compile job': [{ build: null }],
    'two compile jobs': [{ jobs: [selection, build, build] }],
    'incomplete job list': [{ total: 4 }],
    'no job list': [{ jobs: {}, total: 0 }],
    'selection of another attempt': [{ jobs: [{ ...selection, run_attempt: 2 }, build] }],
    'compile of another attempt': [{ build: { run_attempt: 2 } }],
    'compile of another commit': [{ build: { head_sha: 'b'.repeat(40) } }],
    'compile without its own fingerprint': [{ compiled: null }],
    'compile of other inputs': [{ compiled: { key: OTHER_KEY } }],
    'compile of another pull request': [{ compiled: { pr: 78 } }],
    'no runner': [{ build: { runner_id: null } }],
    'a Linux runner': [{ build: { labels: ['ubuntu-24.04'] } }],
    'no compile step': [{ build: { steps: [steps[1], record(COMPILED_RECORD)] } }],
    'no pinned toolchain step': [{ build: { steps: [steps[0], record(COMPILED_RECORD)] } }],
    'waiting compile in a finished run': [{ build: mac.waiting, run: { status: 'completed' } }],
    'failed run': [{ run: { conclusion: 'failure' } }],
    'cancelled run': [{ run: { conclusion: 'cancelled' } }],
    'run replaced by a new attempt': [{}, { current: { run_attempt: 2 } }],
    'run changed to another commit': [{}, { current: { head_sha: 'b'.repeat(40) } }],
    'run without a known state': [{}, { current: { status: 'unknown', conclusion: null } }],
  };
  for (const [name, [changes, options]] of Object.entries(cases)) {
    const state = await inspect(pullRun(changes), options);
    assert.ok(
      !['success', 'unfinished', 'unrelated', 'different'].includes(state),
      `${name}: ${state}`,
    );
  }
});

test('unreadable evidence is an error, which the selection turns into a compile', async () => {
  const { run } = pullRun();
  const failing = async () => {
    throw new Error('GitHub API 503');
  };
  await assert.rejects(findPullRequestCompile(context, [run], failing, now), /503/);
  await assert.rejects(
    listPullRequestRuns(context, async () => ({}), now),
    /invalid/,
  );
});

test('the newest compile with identical inputs decides', async () => {
  const other = { requested: { key: OTHER_KEY }, compiled: { key: OTHER_KEY } };
  const [older, changed, reused] = [at(500), at(600, other), at(700, { requested: null })];
  assert.equal((await find([older, changed, reused])).decision.runId, 500);
  for (const state of ['failure', 'cancelled', 'timedOut', 'unallocated'])
    assert.equal(
      (await find([older, at(800, { build: mac[state] })])).decision.reuse,
      false,
      state,
    );
});

test('only a waiting or running compile of identical inputs is taken over', async () => {
  for (const state of ['waiting', 'running']) {
    const entry = pullRun({ build: mac[state] });
    assert.deepEqual((await find([entry])).decision, {
      reuse: false,
      reason: 'identical-compile-unfinished',
      awaited: { runId: 500, attempt: 1, source: entry.run.head_sha },
    });
    const different = pullRun({ build: mac[state], requested: { key: OTHER_KEY } });
    assert.deepEqual((await find([different])).decision, miss('no-identical-compile'));
    // A newer push with other inputs has already asked to cancel it.
    const newer = at(600, { build: mac.waiting, requested: { key: OTHER_KEY } });
    assert.deepEqual((await find([entry, newer])).decision, miss('identical-compile-replaced'));
  }
});

test('a long history compiles instead of reading every run', async () => {
  const history = Array.from({ length: 21 }, (_, index) => at(501 + index, { requested: null }));
  const { decision, asked } = await find([at(500), ...history]);
  assert.deepEqual(decision, miss('too-many-runs'));
  assert.equal(asked.length, 21);
});

test('only an unfinished run can still hold an outdated compile', () => {
  const [done, live] = [at(500).run, at(600, { build: mac.running }).run];
  assert.equal(hasUnfinishedRun([done]), false);
  assert.equal(hasUnfinishedRun([done, live]), true);
  assert.equal(hasUnfinishedRun([done, live], live.id), false);
  assert.equal(live.head_branch, BRANCH);
});
