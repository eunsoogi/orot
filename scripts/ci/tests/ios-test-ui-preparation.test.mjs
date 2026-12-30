import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { hostConnectionTest } from '../ios-test-preparation-contract.mjs';
import { readIosHostPreparationObservations } from '../ios-test-ui-preparation-runner.mjs';
import { uiPreparationFixture as fixture } from './support/ios-ui-preparation-fixture.mjs';

function hostResultReport(result = 'Passed') {
  return {
    testNodes: [
      {
        nodeType: 'Unit test bundle',
        name: 'OrotIntegrationTests',
        children: [
          {
            nodeType: 'Test Case',
            nodeIdentifier: hostConnectionTest.split('/').slice(1).join('/') + '()',
            result,
            durationInSeconds: 1,
          },
        ],
      },
    ],
  };
}

test('prepares the genuine host case once on the owned destination without another boot, retry or unsupported GUI command', () => {
  for (const profile of ['speech', 'backup', 'fixtures']) {
    const value = fixture({ profile });
    try {
      assert.equal(value.outcome.status, 0, value.outcome.stderr);
      const runs = value.calls.filter((call) => call.name === 'xcodebuild');
      assert.equal(runs.length, 1);
      assert.deepEqual(
        runs[0].args.filter((arg) => arg.startsWith('-only-testing:')),
        ['-only-testing:' + hostConnectionTest],
      );
      assert.ok(runs[0].args.includes('platform=iOS Simulator,id=' + value.owner.udid));
      assert.equal(
        value.calls.filter(
          (call) => call.name === 'xcrun' && call.args[1] === 'list' && call.args[2] === '-j',
        ).length,
        1,
        'the host runner owns the single fresh Simulator inventory check before Xcode',
      );
      assert.ok(
        !value.calls.some((call) =>
          ['boot', 'shutdown', 'delete'].some((action) => call.args.includes(action)),
        ),
      );
      assert.deepEqual(
        value.calls.filter((call) => call.name === 'open').map((call) => call.args),
        [['-a', join(value.root, 'SelectedXcode.app/Contents/Applications/DeviceHub.app')]],
      );
      const report = JSON.parse(readFileSync(join(value.output, 'ui-bootstrap.json')));
      assert.equal(report.hostConnectionVerified, true);
      assert.equal(report.guiApplication, 'DeviceHub');
      assert.equal(report.targetedGuiLaunch, 'unsupported');
      assert.equal(report.guiLaunch, 'opened');
      assert.equal(report.screenshot, 'captured');
      assert.ok(Number.isFinite(report.elapsedMonotonicMs));
      assert.ok(report.elapsedMonotonicMs >= 0);
      assert.ok(!('accessibilityReady' in report));
    } finally {
      rmSync(value.root, { recursive: true, force: true });
    }
  }
});

test('an unavailable optional GUI launch stays diagnostic and cannot invent Accessibility readiness', () => {
  const value = fixture({ guiFailure: true });
  try {
    assert.equal(value.outcome.status, 0, value.outcome.stderr);
    const report = JSON.parse(readFileSync(join(value.output, 'ui-bootstrap.json')));
    assert.equal(report.guiLaunch, 'unavailable');
    assert.ok(!('accessibilityReady' in report));
    assert.equal(value.calls.filter((call) => call.name === 'open').length, 1);
  } finally {
    rmSync(value.root, { recursive: true, force: true });
  }
});

test('an unavailable optional screenshot cannot manufacture readiness or prevent actual XCUI execution', () => {
  const value = fixture({ screenshotFailure: true });
  try {
    assert.equal(value.outcome.status, 0, value.outcome.stderr);
    const report = JSON.parse(readFileSync(join(value.output, 'ui-bootstrap.json')));
    assert.equal(report.screenshot, 'unavailable');
    assert.equal(report.hostConnectionVerified, true);
    assert.ok(!('accessibilityReady' in report));
  } finally {
    rmSync(value.root, { recursive: true, force: true });
  }
});

for (const [neverEnds, field] of [
  ['io', 'screenshot'],
  ['open', 'guiLaunch'],
])
  test(`a ${field} that never answers cannot stall a preparation whose host test has passed`, () => {
    const value = fixture({ neverEnds });
    try {
      assert.equal(value.outcome.status, 0, `${value.outcome.signal} ${value.outcome.stderr}`);
      const report = JSON.parse(readFileSync(join(value.output, 'ui-bootstrap.json')));
      assert.equal(report[field], 'unavailable');
      assert.equal(report.hostConnectionVerified, true);
      // It is asked once and ended, so it does not go on using the Mac during the planned tests.
      assert.equal(value.calls.filter((call) => call.args[1] === 'io').length, 1);
      assert.equal(spawnSync('pgrep', ['-f', value.root], { encoding: 'utf8' }).stdout, '');
    } finally {
      spawnSync('pkill', ['-KILL', '-f', value.root]);
      rmSync(value.root, { recursive: true, force: true });
    }
  });

test('a failed first integration host result remains failed and prevents later preparation evidence', () => {
  const value = fixture({ hostFailure: true });
  try {
    assert.notEqual(value.outcome.status, 0);
    assert.equal(value.calls.filter((call) => call.name === 'xcodebuild').length, 1);
    assert.ok(!existsSync(join(value.output, 'ui-bootstrap.json')));
    assert.ok(!value.calls.some((call) => call.args[1] === 'io'));
  } finally {
    rmSync(value.root, { recursive: true, force: true });
  }
});

test('refuses local or inactive destinations before executing integration preparation', () => {
  for (const options of [{ github: false }, { state: 'Shutdown' }]) {
    const value = fixture(options);
    try {
      assert.notEqual(value.outcome.status, 0);
      assert.ok(!value.calls.some((call) => call.name === 'xcodebuild'));
    } finally {
      rmSync(value.root, { recursive: true, force: true });
    }
  }
});

test('refuses absent or relative selected Xcode directories before executing integration preparation', () => {
  for (const selectedDeveloper of ['missing', 'relative']) {
    const value = fixture({ selectedDeveloper });
    try {
      assert.notEqual(value.outcome.status, 0);
      assert.match(value.outcome.stderr, /explicit selected Xcode directory/);
      assert.ok(!value.calls.some((call) => call.name === 'xcodebuild'));
    } finally {
      rmSync(value.root, { recursive: true, force: true });
    }
  }
});

test('raw xcresult verification requires the exact host case to pass', () => {
  const root = mkdtempSync(join(tmpdir(), 'orot-ui-preparation-result-'));
  const resultBundle = join(root, 'host-preparation.xcresult');
  mkdirSync(resultBundle);
  const calls = [];
  try {
    const observations = readIosHostPreparationObservations(resultBundle, (command, args) => {
      calls.push({ command, args });
      return JSON.stringify(hostResultReport());
    });
    assert.deepEqual(observations, [
      { identifier: hostConnectionTest, result: 'Passed', duration: 1 },
    ]);
    assert.deepEqual(calls, [
      {
        command: 'xcrun',
        args: ['xcresulttool', 'get', 'test-results', 'tests', '--path', resultBundle, '--compact'],
      },
    ]);
    assert.throws(
      () =>
        readIosHostPreparationObservations(resultBundle, () =>
          JSON.stringify(hostResultReport('Failed')),
        ),
      /did not pass on its first execution/,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
