import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareShadowWithAuthoritative as compare } from '../mobile-shadow-compare.mjs';
import {
  HEAD,
  baseJobs,
  completedArtifacts,
  createHarness,
  inheritJobs,
  makePlan,
  makeRun,
  makeShadow,
  makeShard,
  samePull,
  ts,
} from './mobile-pr-evidence-fixture.mjs';

const shadowRerun = {
  'mobile_shadow_pilot / Mobile shadow selection pilot': {
    started_at: ts(19),
    completed_at: ts(20),
    runner_id: 100,
  },
};

test('inherited attempt jobs allow non-mobile and multi-hop reruns without attempt-N artifacts', async () => {
  const jobs1 = baseJobs(1);
  const run2 = makeRun({ run_attempt: 2, pull_requests: [samePull(71)] });
  const nonMobile = createHarness({
    run: run2,
    jobsByAttempt: { 1: jobs1, 2: inheritJobs(jobs1, 2) },
    artifacts: {},
  });
  assert.deepEqual(await nonMobile.reader(run2, run2), { misses: [], comparison: null });

  const jobs2 = inheritJobs(jobs1, 2);
  const jobs3 = inheritJobs(jobs2, 3);
  const run3 = makeRun({ run_attempt: 3, pull_requests: [samePull(71)] });
  const multiHop = createHarness({
    run: run3,
    jobsByAttempt: { 1: jobs1, 2: jobs2, 3: jobs3 },
    artifacts: {},
  });
  assert.deepEqual(await multiHop.reader(run3, run3), { misses: [], comparison: null });
});

test('partial rerun accepts inherited selection with incomplete report and rejects missing outputs', async () => {
  const run = makeRun({ run_attempt: 2, pull_requests: [samePull(71)] });
  const jobs1 = baseJobs(1);
  const shadow = makeShadow();
  const incomplete = compare({
    shadowPlan: shadow,
    authoritativeResult: { complete: false },
    prNumber: 71,
    headSha: HEAD,
  });
  const rerunJobs = inheritJobs(jobs1, 2, {
    'mobile_shard_5 / mobile-5': { started_at: ts(15), completed_at: ts(19), runner_id: 99 },
    ...shadowRerun,
  });
  const partialArtifacts = {
    [`ci-mobile-plan-${run.id}-1`]: { 'plan.json': makePlan('full') },
    [`ci-mobile-shadow-pilot-${run.id}-2`]: {
      'comparison.json': incomplete,
      'selection-plan.json': shadow,
    },
    [`ci-unit-component-mobile-5-${run.id}-2`]: { 'jest-sanitized.json': makeShard(4, false) },
  };
  const partial = createHarness({
    run,
    jobsByAttempt: { 1: jobs1, 2: rerunJobs },
    artifacts: partialArtifacts,
  });
  assert.deepEqual(await partial.reader(run, run), { misses: [], comparison: null });

  const missingShard = { ...partialArtifacts };
  delete missingShard[`ci-unit-component-mobile-5-${run.id}-2`];
  await assert.rejects(
    () =>
      createHarness({
        run,
        jobsByAttempt: { 1: jobs1, 2: rerunJobs },
        artifacts: missingShard,
      }).reader(run, run),
    /artifact ci-unit-component-mobile-5-/,
  );

  const rerunSelect = inheritJobs(jobs1, 2, {
    'Select Unit Test scope': { started_at: ts(12), completed_at: ts(13), runner_id: 88 },
    ...shadowRerun,
  });
  await assert.rejects(
    () =>
      createHarness({
        run,
        jobsByAttempt: { 1: jobs1, 2: rerunSelect },
        artifacts: partialArtifacts,
      }).reader(run, run),
    /missing selection plan of actual attempt/,
  );

  const mixed = completedArtifacts(run.id, 71);
  mixed[`ci-mobile-shadow-pilot-${run.id}-2`] = mixed[`ci-mobile-shadow-pilot-${run.id}-1`];
  await assert.rejects(
    () =>
      createHarness({ run, jobsByAttempt: { 1: jobs1, 2: rerunJobs }, artifacts: mixed }).reader(
        run,
        run,
      ),
    /artifact ci-unit-component-mobile-1-.*-2/,
  );
});

test('cancelled shadow comparison after five settled full shards remains fail-closed', async () => {
  const run = makeRun({ conclusion: 'cancelled', pull_requests: [samePull(71)] });
  const jobs = baseJobs(1, {
    shards: { 1: { conclusion: 'failure' }, 4: { conclusion: 'failure' } },
    shadow: { conclusion: 'cancelled' },
  });
  const harness = createHarness({
    run,
    jobsByAttempt: { 1: jobs },
    artifacts: { [`ci-mobile-plan-${run.id}-1`]: { 'plan.json': makePlan('full') } },
  });
  await assert.rejects(() => harness.reader(run, run), /authoritative comparison missing/);
});
