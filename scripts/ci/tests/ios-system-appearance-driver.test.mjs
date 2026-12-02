import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { systemDisplayModeTest } from '../ios-acceptance-diagnostic-inventory.mjs';
import {
  runSystemAppearanceTest,
  verifySystemAppearanceSelection,
} from '../run-ios-system-appearance-test.mjs';

const udid = 'fe26bb17-afa9-46ef-9983-4653ebb6a629';

function fixture(
  t,
  { stages, baseline = 'light', forcedReadback, mode = 'Booted', installed = false },
) {
  const directory = mkdtempSync(join(tmpdir(), 'orot-system-appearance-host-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const paths = {
    ownerFile: join(directory, 'owner.json'),
    runFile: 'test.xctestrun',
    results: 'test.xcresult',
  };
  writeFileSync(paths.ownerFile, JSON.stringify({ profile: 'core', udid }));
  let current = baseline;
  let verified = false;
  const changes = [];
  const dependencies = {
    verify(owner, profile) {
      assert.deepEqual(owner, { profile: 'core', udid });
      assert.equal(profile, 'core');
      verified = true;
      return { state: mode };
    },
    simctl(args) {
      assert.ok(verified);
      if (args[0] === 'get_app_container') {
        assert.deepEqual(args, ['get_app_container', udid, 'com.orot.mobile', 'app']);
        if (installed) return '/owned/Orot.app';
        throw Object.assign(new Error('Absent'), {
          status: 2,
          stderr: 'domain=NSPOSIXErrorDomain, code=2',
        });
      }
      assert.deepEqual(args.slice(0, 3), ['ui', udid, 'appearance']);
      if (args.length === 4) {
        current = args[3];
        changes.push(current);
      }
      return (forcedReadback?.(current) ?? current) + '\n';
    },
    async execute({ identifiers, command, handle, activeStages, environment }) {
      assert.deepEqual(identifiers, [systemDisplayModeTest]);
      assert.deepEqual(command.slice(2), [
        'core',
        paths.runFile,
        paths.ownerFile,
        paths.results,
        systemDisplayModeTest,
      ]);
      assert.deepEqual(activeStages, ['change-system-appearance', 'restore-system-appearance']);
      assert.equal(environment.TEST_RUNNER_OROT_IOS_SYSTEM_APPEARANCE_BASELINE, baseline);
      return stages(handle);
    },
  };
  return { run: () => runSystemAppearanceTest(paths, dependencies), changes };
}

const change = { stage: 'change-system-appearance' };
const restore = { stage: 'restore-system-appearance' };
const complete = { stage: 'complete', passed: true };

test('the normal runner accepts this case only as an owned single-case Core session', () => {
  const scope = { TEST_RUNNER_OROT_IOS_SYSTEM_APPEARANCE_BASELINE: 'light' };
  for (const [profile, tests, session, environment] of [
    ['duo', [systemDisplayModeTest], true, scope],
    ['core', ['OrotUITests/Another/testCase', systemDisplayModeTest], true, scope],
    ['core', [systemDisplayModeTest], false, scope],
    ['core', [systemDisplayModeTest], true, {}],
  ]) {
    assert.throws(
      () => verifySystemAppearanceSelection(profile, tests, session, environment),
      /requires run-ios-system-appearance-test/,
    );
  }
  verifySystemAppearanceSelection('core', [systemDisplayModeTest], true, scope);
  verifySystemAppearanceSelection('core', ['OrotUITests/Another/testCase'], false, {});
});

test('the exact diagnostic changes the owned OS setting, verifies readback, and restores it', async (t) => {
  const { run, changes } = fixture(t, {
    baseline: 'dark',
    stages(handle) {
      handle(change);
      handle(restore);
      handle(complete);
      return { status: 0 };
    },
  });
  await run();
  assert.deepEqual(changes, ['light', 'dark']);
});

test('a cancellation after the first change restores the initial appearance', async (t) => {
  const { run, changes } = fixture(t, {
    stages(handle) {
      handle(change);
      return { status: 1, failure: 'cancelled by SIGINT' };
    },
  });
  await assert.rejects(run, /cancelled by SIGINT/);
  assert.deepEqual(changes, ['dark', 'light']);
});

test('a failed OS readback rejects the change and still restores the initial appearance', async (t) => {
  const { run, changes } = fixture(t, {
    forcedReadback: (actual) => (actual === 'dark' ? 'unknown' : actual),
    stages: (handle) => handle(change),
  });
  await assert.rejects(run, /Unexpected Simulator appearance readback: unknown/);
  assert.deepEqual(changes, ['dark', 'light']);
});

test('an out-of-order request fails before changing any setting', async (t) => {
  const { run, changes } = fixture(t, { stages: (handle) => handle(restore) });
  await assert.rejects(run, /before restoring System appearance/);
  assert.deepEqual(changes, []);
});

test('zero exit without a matching XCTest completion does not pass', async (t) => {
  const { run, changes } = fixture(t, {
    stages(handle) {
      handle(change);
      handle(restore);
      return { status: 0 };
    },
  });
  await assert.rejects(run, /did not complete/);
  assert.deepEqual(changes, ['dark', 'light']);
});

test('a destination that fails ownership readiness is never mutated', async (t) => {
  const { run, changes } = fixture(t, { mode: 'Shutdown' });
  await assert.rejects(run, /booted owned Core Simulator/);
  assert.deepEqual(changes, []);
});

test('a destination with an existing app is never tested or mutated', async (t) => {
  const { run, changes } = fixture(t, { installed: true });
  await assert.rejects(run, /fresh owned Core Simulator/);
  assert.deepEqual(changes, []);
});
