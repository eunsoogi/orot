import assert from 'node:assert/strict';
import test from 'node:test';
import {
  findMissedFailures,
  HEALTH_ARTIFACT,
  nextHealthState,
} from '../mobile-selection-health.mjs';
import { evaluateQualification } from '../mobile-selection-qualification.mjs';
import {
  BASE,
  correction,
  DIGESTS,
  pullRequest,
  sha,
  testPath,
} from './mobile-selection-fixtures.mjs';
import {
  decide,
  failing,
  hosted,
  mainRun,
  PASSED,
  prediction,
  qualify,
} from './mobile-selection-hosted-fixture.mjs';

const ALPHA = testPath('alpha');
const BETA = testPath('beta');

test('a healthy main and a qualifying report are both needed for a selected run', async () => {
  const github = hosted();
  const qualification = qualify();
  await mainRun(github, 1);
  assert.match((await decide(github, qualification)).reason, /qualification-not-seen-on-main/);
  await mainRun(github, 2, { qualification });
  assert.equal((await decide(github, qualification)).mode, 'selected');
  const none = evaluateQualification(null, DIGESTS);
  assert.deepEqual(
    [(await decide(github, none)).mode, (await decide(github, none)).reason],
    ['full', 'qualification-missing'],
  );
  for (const env of [{ OROT_FULL_MOBILE_TESTS: 'true' }, { GITHUB_RUN_ATTEMPT: '2' }])
    assert.equal((await decide(github, qualification, { env })).mode, 'full');
});

test('a legacy reuse flag cannot read earlier passes or skip an affected test', async () => {
  const github = hosted();
  const qualification = { ...qualify(), reuse: true };
  await mainRun(github, 1);
  await mainRun(github, 2, { qualification });
  let priorReads = 0;
  github.evidence.priorPasses = async () => {
    priorReads++;
    throw new Error('Historical pass evidence must not be read.');
  };
  const result = await decide(github, qualification);
  assert.equal(result.mode, 'selected');
  assert.deepEqual(result.tests[ALPHA], { action: 'run', reason: 'affected' });
  assert.equal(priorReads, 0);
});

test('the shared comparison keeps the complete suite for stacked bases and unclear changes', async () => {
  const github = hosted();
  const qualification = qualify();
  await mainRun(github, 1);
  await mainRun(github, 2, { qualification });
  const { base } = pullRequest().pull_request;
  const stacked = pullRequest({ base: { ...base, sha: sha(999), ref: 'work/parent' } });
  const cases = [
    [{ payload: stacked }, /^base-is-not-default-branch$/],
    [{ changed: '' }, /^no-changed-paths$/],
    [{ changed: 'M\0pnpm-lock.yaml\0' }, /^global-input /],
    [{ changed: 'M\0apps/mobile/jest.config.js\0' }, /^global-input /],
    [{ changed: 'M\0.github/workflows/unit-test.yml\0' }, /^global-input /],
    [{ changed: 'M\0apps/mobile/src/alpha.ts' }, /./],
  ];
  for (const [options, reason] of cases) {
    const plan = await decide(github, qualification, options);
    assert.equal(plan.mode, 'full', JSON.stringify(options));
    assert.match(plan.reason, reason);
  }
});

test('a missed failure restores the complete suite until its correction is qualified', async () => {
  const github = hosted();
  const qualification = qualify();
  await mainRun(github, 1);
  await mainRun(github, 2, { qualification });
  // The daily run fails a test that selection would have left out.
  const state = await mainRun(github, 3, {
    qualification,
    event: 'schedule',
    results: failing(BETA),
    predicted: [ALPHA],
  });
  assert.deepEqual(state.misses, [{ sha: sha(3), test: BETA, kind: 'skip', runId: 3 }]);
  const next = await decide(github, qualification);
  assert.equal(next.mode, 'full');
  assert.equal(next.reason, `missed-failure sha=${sha(3)} test=${BETA}`);
  assert.ok(Object.values(next.tests).every(({ action }) => action === 'run'));

  // Green runs beyond the history window carry the miss instead of forgetting it.
  for (let number = 4; number < 20; number += 1) await mainRun(github, number, { qualification });
  assert.match((await decide(github, qualification)).reason, /^missed-failure sha=0+3 /);

  // Another report without the correction is not enough, even after main has seen it.
  const unrelated = qualify({
    collectionSeconds: { main: Array(6).fill(20), pullRequest: Array(6).fill(15) },
  });
  await mainRun(github, 20, { qualification: unrelated });
  assert.match((await decide(github, unrelated)).reason, /^missed-failure/);
  const corrected = qualify({ corrections: [correction(state.misses[0])] });
  assert.equal((await decide(github, corrected)).mode, 'full');
  await mainRun(github, 21, { qualification: corrected });
  assert.equal((await decide(github, corrected)).mode, 'selected');
});

test('a predicted main failure pauses selection only until a later main run passes', async () => {
  const github = hosted();
  const qualification = qualify();
  await mainRun(github, 1);
  await mainRun(github, 2, { qualification });
  const state = await mainRun(github, 3, {
    qualification,
    results: failing(ALPHA),
    predicted: [ALPHA],
  });
  assert.deepEqual(state.misses, []);
  assert.match(
    (await decide(github, qualification)).reason,
    /^main-missed-failure-recovery sha=0+3$/,
  );
  await mainRun(github, 4, { qualification });
  assert.equal((await decide(github, qualification)).mode, 'selected');
});

test('main runs without a readable mobile result cannot hide a failure behind them', async () => {
  const qualification = qualify();
  const main = { event: 'push', head_branch: 'main', head_sha: sha(4) };
  const healthyMain = async () => {
    const github = hosted();
    await mainRun(github, 1);
    await mainRun(github, 2, { qualification });
    return github;
  };
  const skipped = { 'Select Unit Test scope': 'success', mobile_shard_1: 'skipped' };
  const cases = [
    // Changes without mobile inputs and a first attempt still in progress prove nothing.
    [{}, skipped, 'selected'],
    [{ conclusion: 'failure' }, skipped, 'selected'],
    [{ status: 'in_progress', conclusion: null }, {}, 'selected'],
    [{ status: 'in_progress', conclusion: null, run_attempt: 2 }, {}, 'full'],
    [{ conclusion: 'cancelled' }, {}, 'full'],
    [
      { conclusion: 'failure' },
      { 'Select Unit Test scope': 'failure', mobile_shard_1: 'skipped' },
      'full',
    ],
  ];
  for (const [run, jobs, mode] of cases) {
    const github = await healthyMain();
    github.add({ ...main, ...run }, {}, jobs);
    assert.equal((await decide(github, qualification)).mode, mode, JSON.stringify([run, jobs]));
  }
  // Many unrelated runs push a failure back in the list without clearing it.
  const github = await healthyMain();
  await mainRun(github, 3, { qualification, results: failing(ALPHA), predicted: [ALPHA] });
  for (let index = 0; index < 15; index += 1) github.add(main, {}, skipped);
  assert.match((await decide(github, qualification)).reason, /^main-missed-failure-recovery/);
});

test('a failed main run that nobody compared stays open after main recovers', async () => {
  const github = hosted();
  const qualification = qualify();
  await mainRun(github, 1);
  await mainRun(github, 2, { qualification });
  await mainRun(github, 3, { qualification, results: failing(BETA), audited: false });
  await mainRun(github, 4, { qualification });
  assert.equal((await decide(github, qualification)).reason, `missed-failure sha=${sha(3)} test=*`);
});

test('a failure that the merged pull request reused or skipped is a miss even when predicted', () => {
  for (const action of ['reuse', 'skip', 'run']) {
    const pullRequestPlan = { mode: 'selected', tests: { [ALPHA]: { action } } };
    const { misses } = findMissedFailures({
      prediction: prediction([ALPHA]),
      results: failing(ALPHA),
      revision: BASE,
      runId: 1,
      pullRequestPlan,
    });
    assert.deepEqual(
      misses.map(({ kind }) => kind),
      action === 'run' ? [] : [action],
    );
  }
});

test('lost, cancelled or unaudited main history keeps the complete suite', async () => {
  const qualification = qualify();
  const lost = nextHealthState({
    previous: [],
    comparison: { complete: true, failed: [], misses: [] },
    qualification,
    revision: BASE,
    runId: 1,
  });
  assert.equal(lost.misses[0].kind, 'history-unavailable');

  assert.match((await decide(hosted(), qualification)).reason, /main-history-unavailable/);
  for (const broken of [{ results: { ...PASSED, complete: false } }, { audited: false }]) {
    const github = hosted();
    await mainRun(github, 1);
    await mainRun(github, 2, { qualification });
    await mainRun(github, 3, { qualification, ...broken });
    assert.match((await decide(github, qualification)).reason, /^main-missed-failure-recovery/);
  }
  const damaged = hosted();
  await mainRun(damaged, 1);
  await mainRun(damaged, 2, { qualification });
  damaged.files.set(`2/${HEALTH_ARTIFACT}`, { schemaVersion: 9 });
  assert.match((await decide(damaged, qualification)).reason, /main-history-unavailable/);
  const offline = hosted();
  offline.evidence.mainRuns = async () => {
    throw new Error('offline');
  };
  assert.equal((await decide(offline, qualification)).reason, 'evidence-unavailable');
});
