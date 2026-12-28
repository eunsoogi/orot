import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import test from 'node:test';
import { describeRuntimeMount } from '../ios-simulator-runtime-mount.mjs';
import { hostedStep, report } from './fixtures/ios-simulator-stop.mjs';
import { workflow } from './fixtures/ios-workflow.mjs';

const speechAssets =
  'SpeechAssetPreparationTests/testSelectedKoreanAssetsInstallWithoutRecognizingAnyFixture';
const focusedStep = workflow('.github/workflows/ios-focused.yml').jobs.execution.steps.find(
  (step) => step.run?.includes('run-ios-stage.mjs speech-assets'),
).run;
const cohortStep = workflow('.github/actions/ios-test-cohort-run/action.yml').runs.steps.find(
  (step) => step.run?.includes('run-ios-test-cohort.mjs'),
).run;

/** Run one hosted step and always remove its files. */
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

check(
  'a Simulator that stopped after app preparation is named as a setup failure and not as a failed voice test',
  focusedStep,
  { inventories: [{ state: 'Shutdown' }] },
  (value) => {
    assert.equal(value.stage().stage, 'speech-assets');
    assert.equal(value.stage().outcome, 'simulator-stopped');
    assert.match(
      value.log,
      /::error title=Simulator stopped before the test::.*state Shutdown at \d{4}-/,
    );
    assert.ok(value.log.includes(`screenshot" at ${value.lastCommand.at}`), value.log);
    assert.match(value.log, /This is a setup failure, not a test result/);
    const stop = JSON.parse(value.read('simulator-stop.json'));
    assert.equal(stop.runtimeMount[0].mount, 'disk-image');
    assert.match(
      value.read('speech-assets.xcresult.simulator-service.log'),
      /synthetic service log/,
    );
    const calls = value.calls();
    assert.ok(!calls.some(({ name }) => name === 'xcodebuild'));
    // Nothing starts the device again: the cause must stay visible.
    assert.ok(!calls.some(({ args }) => ['boot', 'bootstatus'].includes(args[1])));
    const summary = spawnSync(
      process.execPath,
      [resolve('scripts/ci/ios-stage-report.mjs'), value.evidence],
      { encoding: 'utf8', env: { ...process.env, GITHUB_STEP_SUMMARY: '' } },
    );
    assert.match(summary.stdout, /\| speech-assets \| simulator-stopped \|/);
  },
);

for (const [name, after] of [
  ['stops', { state: 'Shutdown' }],
  ['loses its runtime', { state: 'Shutdown', isAvailable: false }],
])
  check(
    `a Simulator that ${name} while Xcode starts is not a failed test, because no case ran`,
    focusedStep,
    { inventories: [{ state: 'Booted' }, after] },
    (value) => {
      assert.equal(value.stage().outcome, 'simulator-stopped');
      assert.equal(value.calls().filter((call) => call.name === 'xcodebuild').length, 1);
      assert.equal(value.log.includes('its runtime was unavailable'), after.isAvailable === false);
    },
  );

for (const [name, options] of [
  [
    'a failed test keeps its result when the Simulator stops afterwards',
    {
      inventories: [{ state: 'Booted' }, { state: 'Shutdown' }],
      xcodeReport: report(speechAssets + '()', 'Failed'),
    },
  ],
  [
    'a test that cannot start on a booted Simulator stays failed',
    { inventories: [{ state: 'Booted' }] },
  ],
])
  check(name, focusedStep, options, (value) => {
    assert.equal(value.stage().outcome, 'failed');
    assert.equal(value.stopped(), false);
    assert.equal(value.calls().filter((call) => call.name === 'xcodebuild').length, 1);
  });

check(
  'a stop after an earlier failed invocation does not replace that failure',
  focusedStep,
  { inventories: [{ state: 'Shutdown' }], earlier: 'failed' },
  (value) => {
    assert.equal(value.stage().outcome, 'failed');
    assert.match(value.log, /An earlier test invocation of this job had already failed/);
    assert.doesNotMatch(value.log, /This is a setup failure/);
  },
);

check(
  'a cohort report gives the stop as its reason and lists no failed case',
  cohortStep,
  {
    inventories: [{ state: 'Booted' }, { state: 'Booted' }, { state: 'Shutdown' }],
    env: { COHORT: 'speech' },
  },
  (value) => {
    assert.equal(value.stage().stage, 'tests');
    assert.equal(value.stage().outcome, 'simulator-stopped');
    const { passed, tasks } = JSON.parse(value.read('results/results.json'));
    assert.equal(passed, false);
    assert.match(tasks[0].error, /The Simulator stopped before the test could start/);
    assert.equal(tasks[0].firstFailure, undefined);
    assert.deepEqual(tasks[0].observations, []);
    assert.deepEqual(
      tasks.slice(1).map(({ status }) => status),
      ['not-run', 'not-run'],
    );
  },
);

test('a runtime mount is described without paths of the host', () => {
  const runtime = 'com.apple.CoreSimulator.SimRuntime.iOS-26-2';
  const image = { runtimeIdentifier: runtime, build: '23C54', kind: 'kind', state: 'Ready' };
  const describe = (mountPath) =>
    describeRuntimeMount(
      { one: { ...image, mountPath }, other: { ...image, build: '23C52' } },
      { runtime, runtimeBuild: '23C54' },
    );
  for (const [path, mount] of [
    ['/private/var/run/com.apple.security.cryptexd/mnt/com.apple.runtime', 'cryptex'],
    ['/Library/Developer/CoreSimulator/Volumes/iOS_23C54', 'disk-image'],
    ['/another/place', 'other'],
    [undefined, 'none'],
  ])
    assert.deepEqual(describe(path), [{ kind: 'kind', state: 'Ready', mount }]);
});
