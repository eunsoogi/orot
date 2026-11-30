import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { captureInventory, classifyInventory } from '../ios-build-inventory.mjs';
import { workflow } from './fixtures/ios-workflow.mjs';

test('inventory records only fixed platform and availability counts', () => {
  const runtimes = {
    runtimes: [
      {
        identifier: 'com.apple.CoreSimulator.SimRuntime.watchOS-27-0',
        isAvailable: false,
        name: 'private runtime',
      },
      { identifier: 'com.apple.CoreSimulator.SimRuntime.iOS-27-0', isAvailable: true },
      { identifier: 'secret', name: 'private runtime' },
    ],
  };
  const devices = {
    devices: {
      'com.apple.CoreSimulator.SimRuntime.watchOS-27-0': [
        { name: 'private device', udid: 'private-id', isAvailable: false },
        { isAvailable: true },
        {},
      ],
    },
  };
  const result = classifyInventory(runtimes, devices);
  assert.deepEqual(result.watchOS.devices, { available: 1, unavailable: 1, unknown: 1 });
  assert.equal(result.watchOS.runtimes.unavailable, 1);
  assert.equal(result.iOS.runtimes.available, 1);
  assert.equal(result.other.runtimes.unknown, 1);
  assert.doesNotMatch(JSON.stringify(result), /private|secret|27-0/);
  assert.throws(() => classifyInventory(runtimes, { devices: { secret: 'invalid' } }));
});

test('capture queries both inventories without forwarding raw output', () => {
  const calls = [];
  const result = captureInventory((command, args, options) => {
    calls.push([command, args, options.stdio]);
    return JSON.stringify(args[2] === 'runtimes' ? { runtimes: [] } : { devices: {} });
  });
  assert.equal(result.status, 'captured');
  assert.deepEqual(
    calls.map(([command, args]) => [command, ...args]),
    [
      ['xcrun', 'simctl', 'list', 'runtimes', '--json'],
      ['xcrun', 'simctl', 'list', 'devices', '--json'],
    ],
  );
  assert.ok(calls.every(([, , stdio]) => stdio[2] === 'ignore'));
});

test('failed or malformed inventory remains an explicit sanitized diagnostic', () => {
  assert.deepEqual(
    captureInventory(() => {
      throw new Error('private output');
    }),
    { status: 'unavailable' },
  );
  assert.deepEqual(
    captureInventory(() => 'private output'),
    { status: 'unavailable' },
  );
});

test('hosted build captures both phases and preserves diagnostics on failure', () => {
  const steps = workflow('.github/actions/ios-test-products-build/action.yml').runs.steps;
  const index = (name) => steps.findIndex((step) => step.name === name);
  const cleanup = index('Remove unavailable Simulator devices');
  const after = index('Record inventory after cleanup');
  const before = index('Record inventory before build');
  const finalCleanup = index('Remove unavailable Simulator devices before build');
  const build = index('Build without booting a Simulator');
  assert.ok(cleanup >= 0 && after === cleanup + 1 && before === finalCleanup - 1);
  assert.equal(finalCleanup, build - 1);
  assert.equal(
    steps[after].run,
    'node scripts/ci/ios-build-inventory.mjs after-cleanup artifacts/ios-focus/inventory.jsonl',
  );
  assert.equal(
    steps[before].run,
    'node scripts/ci/ios-build-inventory.mjs before-build artifacts/ios-focus/inventory.jsonl',
  );
  assert.equal(steps[after]['continue-on-error'], true);
  assert.equal(steps[before]['continue-on-error'], true);
  const producer = workflow('.github/workflows/ios-test-products-build.yml').jobs.validation.steps;
  const upload = producer.find((step) => step.name === 'Preserve build diagnostics on failure');
  assert.equal(upload.if, 'always()');
  assert.ok(upload.with.path.split('\n').includes('artifacts/ios-focus/*.jsonl'));
  assert.match(readFileSync('scripts/ci/build-ios-tests.mjs', 'utf8'), /fail-on-warning\.mjs/);
});
