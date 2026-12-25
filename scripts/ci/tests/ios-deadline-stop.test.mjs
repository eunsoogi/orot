import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { nameDeadlineStop, readDeadlineStop } from '../ios-deadline-stop.mjs';
import { executeIosTestCohortTasks } from '../ios-test-cohort-execution.mjs';

const start = 1_800_000_000_000;
const finished = 'OrotUITests/FormUITests/testFinished';
const running = 'OrotUITests/FormUITests/testNeverFinishes';
const line = (identifier, rest) => {
  const [target, suite, name] = identifier.split('/');
  return `Test Case '-[${target}.${suite} ${name}]' ${rest}.`;
};
const interruptedLog = [
  line(finished, 'started'),
  line(finished, 'passed (3.000 seconds)'),
  line(running, 'started'),
  'IOS_TEST_TIME_LIMIT stopping the unfinished test before the job limit',
  // XCTest itself calls the interrupted case failed.
  line(running, 'failed (900.000 seconds)'),
];
const invocation = (outcome) =>
  [
    { stage: 'tests', event: 'started', startedAt: start, at: start },
    { stage: 'test-invocation', bundle: 'results.xcresult', event: 'started', at: start + 1 },
    { stage: 'test-invocation', bundle: 'results.xcresult', event: 'finished', outcome },
    { stage: 'tests', event: 'finished', outcome: 'failed', startedAt: start, at: start + 9_000 },
  ].map((entry) => ({ startedAt: start + 1, at: start + 8_000, ...entry }));

function evidence(t, stages, log) {
  const directory = mkdtempSync(join(tmpdir(), 'orot-deadline-stop-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const paths = { directory, stages: join(directory, 'stages.jsonl') };
  writeFileSync(paths.stages, stages.map((entry) => JSON.stringify(entry) + '\n').join(''));
  writeFileSync(join(directory, 'tests.log'), log.join('\n') + '\n');
  return paths;
}

function report({ directory }) {
  const summary = join(directory, 'summary.md');
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    ['scripts/ci/ios-stage-report.mjs', directory, 'tests.log'],
    { encoding: 'utf8', env: { ...process.env, GITHUB_STEP_SUMMARY: summary } },
  );
  assert.equal(status, 0, stderr);
  return {
    stdout,
    summary: readFileSync(summary, 'utf8'),
    times: JSON.parse(readFileSync(join(directory, 'stage-times.json'), 'utf8')),
  };
}

test('a stopped job names the deadline, the stage and the running case once', (t) => {
  const paths = evidence(t, invocation('timed-out'), interruptedLog);
  const { stdout, summary, times } = report(paths);
  const annotation = /^::error title=Stopped at the job deadline::(.+)$/m.exec(stdout)?.[1];
  assert.match(annotation, /1100 s after the job started: tests, test-invocation/);
  assert.ok(annotation.includes(running + ' was running'), annotation);
  assert.match(annotation, /not a failed assertion/);
  assert.ok(summary.includes(annotation));
  assert.equal(times.deadline.test, running);
  assert.deepEqual(
    times.tests.map(({ result }) => result),
    ['passed', 'stopped'],
  );
  // Cleanup writes the report again.
  assert.doesNotMatch(report(paths).stdout, /::error/);
});

test('a stop before any case names the stage alone', (t) => {
  for (const [stage, outcome, expected] of [
    ['app-preparation', 'timed-out', /1155 s .*: app-preparation was stopped while no test case/],
    ['simulator-boot', 'not-started', /1100 s .*: simulator-boot could not start/],
  ]) {
    const entry = { stage, event: 'finished', outcome, startedAt: start, at: start + 1 };
    assert.match(report(evidence(t, [entry], [])).times.deadline.message, expected);
  }
});

test('a failed assertion is not called a deadline stop', (t) => {
  const log = [line(running, 'started'), line(running, 'failed (3.000 seconds)')];
  const { stdout, times } = report(evidence(t, invocation('failed'), log));
  assert.doesNotMatch(stdout, /deadline/);
  assert.equal(times.deadline, null);
  assert.equal(times.tests[0].result, 'failed');
});

test('the cohort report blames the deadline and keeps every finished result', async (t) => {
  const failed = 'OrotUITests/FormUITests/testFailedEarlier';
  const assertion = { message: 'XCTAssertTrue failed' };
  const observations = [
    { identifier: finished, result: 'Passed', duration: 3 },
    { identifier: failed, result: 'Failed', failure: assertion },
    { identifier: running, result: 'Failed', failure: { message: 'Test was interrupted' } },
  ];
  const { directory, stages } = evidence(t, invocation('timed-out'), interruptedLog);
  const stop = readDeadlineStop(stages, [join(directory, 'tests.log'), join(directory, 'none')]);
  const run = (kept) =>
    executeIosTestCohortTasks([{ profile: 'core', suite: 'all', identifiers: [running] }], () => {
      throw nameDeadlineStop(Object.assign(new Error('exit 1'), { observations: kept }), stop);
    });
  const { passed, tasks } = await run(observations);
  assert.equal(passed, false);
  assert.ok(tasks[0].error.includes(stop.message));
  assert.deepEqual(tasks[0].observations.slice(0, 2), observations.slice(0, 2));
  assert.deepEqual(tasks[0].observations[2].failure, { message: stop.message });
  assert.deepEqual(tasks[0].firstFailure.failure, assertion);
  const alone = await run(observations.slice(2));
  assert.equal(alone.tasks[0].firstFailure.failure.message, stop.message);

  const error = new Error('exit 65');
  assert.equal(nameDeadlineStop(error, null), error);
  assert.equal(readDeadlineStop(undefined, []), null);
});
