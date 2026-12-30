import test from 'node:test';
import assert from 'node:assert/strict';
import { captureInventory, classifyInventory } from '../ios-build-inventory.mjs';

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
