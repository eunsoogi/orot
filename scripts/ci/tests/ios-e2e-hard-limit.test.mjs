import assert from 'node:assert/strict';
import test from 'node:test';
import { iosTestExecutionPlan } from '../ios-test-execution-plan.mjs';
import { iosTestCohortTasks } from '../ios-test-cohorts.mjs';
import { iosTestImpactForPath } from '../ios-test-impact.mjs';

test('the hosted execution plan never advertises a test allowance above 20 minutes', () => {
  for (const job of iosTestExecutionPlan()) assert.equal(job.minutes, 20, job.cohort);
});

for (const [suite, count] of [
  ['navigation', 5],
  ['recordings', 3],
  ['calendar', 2],
]) {
  test(`${suite} partitions intact XCTest methods without omitting or repeating observations`, () => {
    const jobs = iosTestExecutionPlan().filter((job) => job.cohort.startsWith(suite + '-'));
    assert.equal(jobs.length, count);
    const identifiers = jobs.flatMap((job) =>
      iosTestCohortTasks(job.cohort).flatMap((task) => task.identifiers),
    );
    const original = iosTestCohortTasks(suite).flatMap((task) => task.identifiers);
    assert.deepEqual(identifiers.slice().sort(), original.slice().sort());
    assert.equal(new Set(identifiers).size, identifiers.length);
    for (const job of jobs) {
      const tasks = iosTestCohortTasks(job.cohort);
      assert.equal(tasks.length, 1);
      assert.equal(tasks[0].mode, 'fixture');
      assert.ok(tasks[0].identifiers.length > 0);
    }
  });
}

test('route timing runs alone and its own source selects only that job', () => {
  const cohort = 'navigation-responsiveness';
  assert.deepEqual(
    iosTestCohortTasks(cohort).flatMap((task) => task.identifiers),
    [
      'OrotUITests/ForegroundResponsivenessUITests/testRoutesReachSavedContentWithAndWithoutSyntheticWrites',
    ],
  );
  const path = 'apps/mobile/ios/OrotUITests/ForegroundResponsivenessUITests.swift';
  assert.deepEqual(iosTestImpactForPath(path).cohorts, [cohort]);
});

// Whole original journeys keep their own setup/reset/cleanup; only independent methods change VM ownership.
test('recording leaves schedule controls, transcript review and playback with complete method coverage', () => {
  for (const [id, count] of [
    ['controls', 7],
    ['review', 3],
    ['playback', 2],
  ]) {
    const cohort = `recordings-${id}`;
    assert.equal(iosTestCohortTasks(cohort)[0].identifiers.length, count);
  }
});
