import assert from 'node:assert/strict';
import test from 'node:test';
import { MAX_RUNS_READ } from '../main-check-health.mjs';
import { nextHealthState, readMainHistory } from '../mobile-selection-health.mjs';
import { sha, testPath } from './mobile-selection-fixtures.mjs';
import { decide, failing, hosted, mainRun, qualify } from './mobile-selection-hosted-fixture.mjs';

const ALPHA = testPath('alpha');
const BETA = testPath('beta');
const SKIPPED = { 'Select Unit Test scope': 'success', mobile_shard_1: 'skipped' };
const qualification = qualify();

/** Two complete main runs, the second of which has seen the qualifying report. */
async function healthyMain(options) {
  const github = hosted(options);
  await mainRun(github, 1);
  await mainRun(github, 2, { qualification });
  return github;
}

function skip(github, count, commit) {
  for (let index = 0; index < count; index += 1)
    github.add({ event: 'push', head_branch: 'main', head_sha: sha(commit) }, {}, SKIPPED);
}

test('a failure stays visible behind any number of runs that skipped mobile tests', async () => {
  for (const count of [0, 9, 10, 11, 30, 39, 40, 45, 98, 150]) {
    for (const [name, reason] of [
      [ALPHA, /^main-missed-failure-recovery sha=0+3$/],
      [BETA, /^missed-failure sha=0+3 /],
    ]) {
      const github = await healthyMain();
      await mainRun(github, 3, { qualification, results: failing(name), predicted: [ALPHA] });
      skip(github, count, 4);
      const plan = await decide(github, qualification);
      assert.equal(plan.mode, 'full', `${count} ${name}`);
      assert.match(plan.reason, count < MAX_RUNS_READ ? reason : /^main-history-unavailable$/);
    }
  }
});

test('skipped runs keep a proven pass only while every run after it can be read', async () => {
  for (const [count, mode] of [
    [0, 'selected'],
    [MAX_RUNS_READ - 1, 'selected'],
    [MAX_RUNS_READ, 'full'],
    [150, 'full'],
  ]) {
    const github = await healthyMain();
    skip(github, count, 3);
    assert.equal((await decide(github, qualification)).mode, mode, String(count));
  }
  // These runs tested a commit that the newest pass lacks, so each of them has to be read.
  const github = await healthyMain();
  skip(github, MAX_RUNS_READ, 9);
  await mainRun(github, 4, { qualification });
  assert.equal((await decide(github, qualification)).reason, 'main-history-has-unread-runs');
});

test('an older run that may contradict the newest pass is read or keeps the complete suite', async () => {
  const late = new Date(Date.now() + 3600000).toISOString();
  const main = { event: 'push', head_branch: 'main', head_sha: sha(3) };
  const failedJobs = { 'mobile_shard_1 / mobile-1': 'failure' };
  // The failure finished after twelve newer passes, so none of their records contains it.
  const slow = await healthyMain();
  const id = slow.add({ ...main, status: 'in_progress', conclusion: null });
  for (let number = 4; number < 16; number += 1) await mainRun(slow, number, { qualification });
  assert.equal((await decide(slow, qualification)).mode, 'selected');
  const failed = { status: 'completed', conclusion: 'failure', updated_at: late, jobs: failedJobs };
  const run = slow.runs.find((entry) => entry.id === id);
  Object.assign(run, failed);
  assert.match(
    (await decide(slow, qualification)).reason,
    /^main-missed-failure-recovery sha=0+3$/,
  );
  // The next audit reads it as well and keeps it open after main recovers.
  const { misses } = await mainRun(slow, 16, { qualification });
  assert.deepEqual(misses, [{ sha: sha(3), runId: id, test: '*', kind: 'unaudited-failure' }]);
  // A newer run can test a commit that lacks the failed one.
  const reordered = await healthyMain();
  await mainRun(reordered, 9, { qualification, results: failing(ALPHA), predicted: [ALPHA] });
  for (let index = 0; index < 12; index += 1) await mainRun(reordered, 4, { qualification });
  assert.match(
    (await decide(reordered, qualification)).reason,
    /^main-missed-failure-recovery sha=0+9$/,
  );
});

test('an audit carries a miss across more skipped runs than a pull request reads', async () => {
  const github = await healthyMain();
  await mainRun(github, 3, { qualification, results: failing(BETA), predicted: [ALPHA] });
  skip(github, 60, 4);
  const state = await mainRun(github, 5, { qualification });
  assert.deepEqual(state.misses, [{ sha: sha(3), test: BETA, kind: 'skip', runId: 3 }]);
  assert.match((await decide(github, qualification)).reason, /^missed-failure sha=0+3 /);

  // Beyond the listed runs nothing proves that no miss was lost, so that is recorded as one.
  const lost = await healthyMain();
  skip(lost, 120, 3);
  const history = await readMainHistory(lost.evidence, { auditing: true });
  assert.equal(history.complete, false);
  const { misses } = nextHealthState({
    previous: history.states,
    historyComplete: history.complete,
    comparison: { complete: true, failed: [], misses: [] },
    qualification,
    revision: sha(4),
    runId: 999,
  });
  assert.deepEqual(
    misses.map(({ kind }) => kind),
    ['history-unavailable'],
  );
});

test('cut or reordered main lists and cut job lists keep the complete suite', async () => {
  const edits = [
    (value) => ({ ...value, workflow_runs: value.workflow_runs?.slice(1) }),
    (value) => ({ ...value, workflow_runs: value.workflow_runs?.toReversed() }),
    (value) => ({ ...value, total_count: undefined }),
    (value) => (value.jobs ? { ...value, total_count: 101 } : value),
  ];
  for (const edit of edits) {
    let damaged = false;
    const github = await healthyMain({ change: (value) => (damaged ? edit(value) : value) });
    assert.equal((await decide(github, qualification)).mode, 'selected');
    damaged = true;
    assert.equal((await decide(github, qualification)).reason, 'evidence-unavailable');
  }
});
