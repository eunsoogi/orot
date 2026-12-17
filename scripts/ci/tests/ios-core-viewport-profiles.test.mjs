import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  iosCoreViewportProfiles,
  iosTestBuildSpec,
  iosTestConfig,
  iosTestSelectionProfile,
} from '../ios-test-config.mjs';
import { iosTestInventory } from '../ios-test-inventory.mjs';
import { verifyIosSimulatorOwnerContract } from '../ios-test-cohorts.mjs';
import { resolveIosTestProfileSelection } from '../ios-test-profile-selection.mjs';
import { systemDisplayModeTest } from '../ios-acceptance-diagnostic-inventory.mjs';
import { runSystemAppearanceTest } from '../run-ios-system-appearance-test.mjs';
import { fixture } from './fixtures/ios-test-runner.mjs';

// Compact and wide only change the destination of a Core run on the narrowest and widest iPhones.
const devices = {
  compact: 'com.apple.CoreSimulator.SimDeviceType.iPhone-SE-3rd-generation',
  wide: 'com.apple.CoreSimulator.SimDeviceType.iPhone-17-Pro-Max',
};
const coreUiTest =
  'OrotUITests/TranscriptEvidenceUITests/testNativeReviewHistoryPlaybackAndDeleteConfirmation';

test('compact and wide use iOS 27.0 on their own iPhones with the Core product', () => {
  assert.deepEqual(iosCoreViewportProfiles, ['compact', 'wide']);
  const core = iosTestConfig('core');
  for (const profile of iosCoreViewportProfiles) {
    const config = iosTestConfig(profile);
    assert.equal(config.runtime, 'com.apple.CoreSimulator.SimRuntime.iOS-27-0');
    assert.equal(config.runtimeBuild, null);
    assert.equal(config.device, devices[profile]);
    assert.deepEqual(
      { ...config, profile: 'core', device: core.device },
      core,
      'only the profile name and device differ from Core',
    );
    assert.deepEqual(iosTestBuildSpec(profile), iosTestBuildSpec('core'));
    assert.ok(iosTestBuildSpec('core').compatibleExecutions.includes(profile));
    assert.equal(iosTestSelectionProfile(profile), 'core');
  }
});

test('existing destinations, including the pinned Speech runtime, are unchanged', () => {
  assert.equal(iosTestConfig('speech').runtime, 'com.apple.CoreSimulator.SimRuntime.iOS-26-2');
  assert.equal(iosTestConfig('speech').runtimeBuild, '23C54');
  assert.equal(
    iosTestConfig('speech').device,
    'com.apple.CoreSimulator.SimDeviceType.iPhone-SE-3rd-generation',
  );
  assert.equal(iosTestConfig('core').device, 'com.apple.CoreSimulator.SimDeviceType.iPhone-18-Pro');
  for (const profile of ['core', 'speech', 'duo', 'backup', 'fixtures', 'provider-data'])
    assert.equal(iosTestSelectionProfile(profile), profile);
  assert.throws(() => iosTestConfig('narrow'), /Unknown integration test profile/);
  assert.throws(() => iosTestInventory('narrow'), /Unknown integration test profile/);
});

test('both profiles expose exactly the Core inventory for every Core suite', () => {
  for (const profile of iosCoreViewportProfiles) {
    for (const suite of ['all', 'integration', 'ui', 'authentication', 'state-persistence'])
      assert.deepEqual(iosTestInventory(profile, suite), iosTestInventory('core', suite));
    assert.throws(() => iosTestInventory(profile, 'journey'), /Unsupported/);
  }
});

test('an owner prepared for one destination cannot be reused by another', () => {
  for (const profile of iosCoreViewportProfiles) {
    const config = iosTestConfig(profile);
    const owner = { profile, runtime: config.runtime, device: config.device, name: 'owned' };
    assert.equal(verifyIosSimulatorOwnerContract(owner, profile).device, devices[profile]);
    for (const other of ['core', ...iosCoreViewportProfiles.filter((item) => item !== profile)])
      assert.throws(() => verifyIosSimulatorOwnerContract(owner, other), /contract mismatch/);
    assert.throws(
      () =>
        verifyIosSimulatorOwnerContract(
          { ...owner, device: iosTestConfig('core').device },
          profile,
        ),
      /contract mismatch/,
    );
  }
});

test('Core selection rules decide what compact and wide may run', () => {
  const fixtureCase = iosTestInventory('fixtures')[0];
  assert.deepEqual(
    resolveIosTestProfileSelection('core', [fixtureCase]),
    resolveIosTestProfileSelection(iosTestSelectionProfile('compact'), [fixtureCase]),
  );
});

for (const profile of iosCoreViewportProfiles) {
  test(`${profile} runs a selected Core UI test on its owned destination`, () => {
    const result = fixture(0, profile, 'all', [coreUiTest]);
    try {
      assert.equal(result.outcome.status, 0, result.outcome.stderr);
      const runs = result.calls.filter((call) => call.name === 'xcodebuild');
      assert.equal(runs.length, 1);
      assert.ok(runs[0].args.some((arg) => arg.includes('fixture-udid')));
      assert.ok(runs[0].args.includes('-only-testing:' + coreUiTest));
      assert.match(runs[0].invocation, /^[0-9a-f-]{36}$/);
    } finally {
      rmSync(result.directory, { recursive: true, force: true });
    }
  });

  test(`${profile} rejects cases that Core would also reject`, () => {
    for (const [selected, message] of [
      [[iosTestInventory('backup')[0]], /isolated host-orchestrated phases/],
      [[iosTestInventory('local-model')[0]], /isolated corpus/],
      [[systemDisplayModeTest], /requires run-ios-system-appearance-test/],
      [['OrotUITests/Not a test'], /Invalid integration test selection/],
    ]) {
      const result = fixture(0, profile, 'all', selected);
      try {
        assert.notEqual(result.outcome.status, 0);
        assert.match(result.outcome.stderr, message);
        assert.ok(!result.calls.some((call) => call.name === 'xcodebuild'));
      } finally {
        rmSync(result.directory, { recursive: true, force: true });
      }
    }
  });

  test(`${profile} system appearance verifies its own owner and passes its profile`, async (t) => {
    const directory = mkdtempSync(join(tmpdir(), 'orot-viewport-appearance-'));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const ownerFile = join(directory, 'owner.json');
    writeFileSync(ownerFile, JSON.stringify({ profile, udid: 'owned-udid' }));
    let current = 'light';
    const verified = [];
    await runSystemAppearanceTest(
      { runFile: 'test.xctestrun', ownerFile, results: 'test.xcresult', profile },
      {
        verify(_owner, requested) {
          verified.push(requested);
          return { state: 'Booted' };
        },
        simctl(args) {
          if (args[0] === 'get_app_container')
            throw Object.assign(new Error('Absent'), {
              status: 2,
              stderr: 'domain=NSPOSIXErrorDomain, code=2',
            });
          if (args.length === 4) current = args[3];
          return current + '\n';
        },
        async execute({ command, handle }) {
          assert.equal(command[2], profile);
          handle({ stage: 'change-system-appearance' });
          handle({ stage: 'restore-system-appearance' });
          handle({ stage: 'complete', passed: true });
          return { status: 0 };
        },
      },
    );
    assert.ok(verified.length > 0 && verified.every((item) => item === profile));
  });
}

test('system appearance refuses destinations outside the Core family', async () => {
  await assert.rejects(
    runSystemAppearanceTest({ runFile: 'a', ownerFile: 'b', results: 'c', profile: 'duo' }),
    /Core, compact or wide/,
  );
});
