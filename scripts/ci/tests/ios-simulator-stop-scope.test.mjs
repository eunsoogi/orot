import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { stageRunEnvironment } from '../ios-job-stages.mjs';
import {
  failedStageOutcome,
  readSimulatorStop,
  writeSimulatorStop,
} from '../ios-simulator-stop-record.mjs';
import { hostedStep, report } from './fixtures/ios-simulator-stop.mjs';
import { workflow } from './fixtures/ios-workflow.mjs';

const speechAssets =
  'SpeechAssetPreparationTests/testSelectedKoreanAssetsInstallWithoutRecognizingAnyFixture';
const focused = workflow('.github/workflows/ios-focused.yml').jobs.execution.steps;
const cohort = workflow('.github/actions/ios-test-cohort-run/action.yml').runs.steps;
const stepOf = (steps, text) => steps.find((step) => step.run?.includes(text)).run;
const focusedStep = stepOf(focused, 'run-ios-stage.mjs speech-assets');
const focusedCleanup = stepOf(focused, 'run-ios-stage.mjs simulator-cleanup');
const cohortStep = stepOf(cohort, 'run-ios-test-cohort.mjs');
const booted = { state: 'Booted' };

function check(name, run, options, verify) {
  test(name, () => {
    const value = hostedStep(run, options);
    try {
      assert.notEqual(value.outcome.status, 0, value.log);
      verify(value);
    } finally {
      value.dispose();
    }
  });
}

/** Leave the record of another run in the job directory before the step starts. */
const leftover = (directory, step) =>
  `printf '%s' '{"message":"EARLIER STOP","earlierFailure":false,"stageRun":"another-run"}' > artifacts/${directory}/simulator-stop.json\n${step}`;

check(
  'a leftover stop record does not hide a failed test of a focused job',
  leftover('ios-focus', focusedStep),
  { inventories: [booted], xcodeReport: report(speechAssets + '()', 'Failed') },
  (value) => assert.equal(value.stage().outcome, 'failed'),
);

/** The failed case and its message must reach the report of the cohort. */
function verifyFailedTask(value, index, identifier) {
  assert.equal(value.stage().stage, 'tests');
  assert.equal(value.stage().outcome, 'failed');
  const task = JSON.parse(value.read('results/results.json')).tasks[index];
  assert.equal(task.status, 'failed');
  assert.doesNotMatch(task.error, /EARLIER STOP/);
  assert.equal(task.firstFailure?.result, 'Failed');
  assert.ok(task.firstFailure.identifier.endsWith(identifier));
  assert.deepEqual(task.observations, [task.firstFailure]);
}

check(
  'a leftover stop record does not hide a failed test of a cohort',
  leftover('ios-cohort', cohortStep),
  {
    inventories: [booted],
    xcodeReport: report(speechAssets + '()', 'Failed'),
    env: { COHORT: 'speech' },
  },
  (value) => verifyFailedTask(value, 0, speechAssets),
);

check(
  'a stop recorded during one task does not hide a failed test of the next task',
  cohortStep,
  {
    inventories: [booted],
    stopDuring: 'speech-preparation',
    taskReports: {
      'speech-preparation': report(speechAssets + '()', 'Passed'),
      'speech-integration': report('SpeechIntegrationTests/testNumberFixture()', 'Failed'),
    },
    env: { COHORT: 'speech' },
  },
  (value) => verifyFailedTask(value, 1, 'SpeechIntegrationTests/testNumberFixture'),
);

check(
  'a failed cleanup after the runtime vanished stays a failed cleanup',
  `(${focusedStep}) || true\n${focusedCleanup}`,
  { inventories: [{ state: 'Shutdown', isAvailable: false }] },
  (value) => {
    assert.equal(value.outcomeOf('speech-assets'), 'simulator-stopped');
    assert.equal(value.outcomeOf('simulator-cleanup'), 'failed');
  },
);

for (const [name, answer, found] of [
  ['a device that left the list', { missing: true }, /state missing/],
  [
    'a device that left the list with its runtime',
    { missing: true, isAvailable: false },
    /state missing.* and its runtime was unavailable/,
  ],
  ['a Simulator list that cannot be read', { fails: true }, /state lookup failed/],
])
  check(
    `${name} is reported with the last successful command, but not as a stop`,
    focusedStep,
    { inventories: [answer] },
    (value) => {
      const line = value.log.split('\n').find((text) => text.startsWith('::error title=Simulator'));
      assert.match(line ?? '', found);
      assert.match(line, /at \d{4}-\d\d-\d\dT/);
      assert.ok(line.includes(`screenshot" at ${value.lastCommand.at}`), line);
      assert.equal(value.stopped(), false);
      assert.equal(value.stage().outcome, 'failed');
    },
  );

check(
  'an empty state is named as unknown',
  focusedStep,
  { inventories: [{ state: '' }] },
  (value) => assert.match(value.log, /::error title=Simulator stopped.*state unknown at \d{4}-/),
);

check(
  'a slow service log ends before its stage, so the stop keeps its name',
  focusedStep,
  // The stage ends 1155 seconds after the job started, which leaves 22 seconds here.
  { inventories: [{ state: 'Shutdown' }], slowLog: true, jobAgeMs: 1_133_000 },
  (value) => {
    assert.equal(value.stage().outcome, 'simulator-stopped');
    assert.match(value.log, /IOS_SIMULATOR_SERVICE_LOG (incomplete|skipped)/);
  },
);

test('a stop belongs to its own stage run and to the stage around it', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'orot-stop-scope-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const job = {
    OROT_JOB_STAGES: join(root, 'stages.jsonl'),
    OROT_JOB_STARTED_AT_MS: String(Date.now()),
  };
  const start = (stage, env) => ({ ...env, ...stageRunEnvironment(stage, env) });
  const tests = start('tests', job);
  const preparation = start('app-preparation', tests);
  assert.ok(+preparation.OROT_JOB_STAGE_ENDS_AT_MS < +tests.OROT_JOB_STAGE_ENDS_AT_MS);
  writeSimulatorStop({ message: 'stop' }, preparation);
  assert.equal(readSimulatorStop(preparation).message, 'stop');
  assert.equal(readSimulatorStop(tests).message, 'stop');
  for (const other of [job, start('tests', job), start('app-preparation', tests)])
    assert.equal(readSimulatorStop(other), null);
});

test('a truncated stop record preserves the original test failure', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'orot-stop-scope-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = { OROT_JOB_STAGES: join(root, 'stages.jsonl'), OROT_JOB_STAGE_RUN: 'tests' };
  writeFileSync(join(root, 'simulator-stop.json'), '{"stageRun":"tests",');
  assert.equal(failedStageOutcome('tests', env), 'failed');
  assert.equal(readSimulatorStop(env), null);
});
