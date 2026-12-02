import assert from 'node:assert/strict';
import { PassThrough, Writable } from 'node:stream';
import test from 'node:test';
import {
  confirmIosBootStatus,
  observeIosBootMigrationMarker,
} from '../ios-test-boot-readiness.mjs';

const clean = { status: 0, signal: null };
const device = { udid: 'owned-fixture', state: 'Booted', isAvailable: true };
const springBoard = 'PID\tStatus\tLabel\n137\t0\tcom.apple.SpringBoard\n';
const inventory =
  '{\n    "com.apple.Preferences" = {\n        CFBundleIdentifier = "com.apple.Preferences";\n    };\n}';

function sample(change = {}) {
  const attempts = [];
  const events = [];
  let clock = 1;
  let timeout = 15_000;
  function step(name, options, callback) {
    attempts.push(name);
    assert.equal(options.killSignal, 'SIGKILL');
    assert.ok(options.timeout > 0 && options.timeout <= timeout);
    timeout = options.timeout;
    clock += change.advance?.[name] ?? 10;
    return callback();
  }
  return {
    attempts,
    events,
    check(outcome = clean, migrationFailed = true) {
      confirmIosBootStatus(outcome, {
        migrationFailed,
        verifyOwner: (options) =>
          step('ownership', options, () => {
            if (change.ownershipError) throw change.ownershipError;
            return { ...device, ...change.device };
          }),
        run: (args, options) => {
          const name = args[0];
          assert.deepEqual(
            args,
            name === 'spawn'
              ? ['spawn', device.udid, 'launchctl', 'list']
              : ['listapps', device.udid],
          );
          return step(name, options, () => {
            if (change.commandError && name === 'listapps') throw change.commandError;
            return name === 'spawn'
              ? (change.springBoard ?? springBoard)
              : (change.inventory ?? inventory);
          });
        },
        lintInventory: (value, options) =>
          step('lint', options, () => {
            assert.equal(value, change.inventory ?? inventory);
            if (change.lintError) throw change.lintError;
          }),
        diagnose: (entry) => events.push(entry),
        now: () => clock,
      });
    },
  };
}

test('a clean status with the split marker checks the same owned booted simulator before proceeding', () => {
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  const progress = [];
  const sink = new Writable({
    write(chunk, _encoding, done) {
      progress.push(String(chunk));
      done();
    },
  });
  const found = observeIosBootMigrationMarker({ stdout, stderr }, sink, sink);
  stderr.write('Data Migr');
  stdout.write('boot progress\n');
  assert.equal(found(), false);
  stderr.write('ation Failed\n');
  assert.equal(found(), true);
  assert.deepEqual(progress, ['Data Migr', 'boot progress\n', 'ation Failed\n']);

  const value = sample();
  value.check(clean, found());
  assert.deepEqual(value.attempts, ['ownership', 'spawn', 'listapps', 'lint']);
  assert.deepEqual(value.events, [
    { event: 'boot-migration-marker-observed' },
    { event: 'boot-migration-readiness-confirmed' },
  ]);
});

test('unmarked boot skips readiness; marker cannot forgive nonzero status or a signal', () => {
  const value = sample();
  value.check(clean, false);
  assert.throws(() => value.check({ status: 7, signal: null }), { status: 7, signal: null });
  assert.throws(() => value.check({ status: null, signal: 'SIGTERM' }), {
    status: null,
    signal: 'SIGTERM',
  });
  assert.deepEqual(value.attempts, []);
  assert.deepEqual(value.events, []);
});

test('fails closed on exact ownership/runtime errors, unbooted devices, unavailable services and malformed inventory', () => {
  for (const [change, step, error] of [
    [
      { ownershipError: new Error('iOS simulator ownership mismatch') },
      'ownership',
      /ownership mismatch/,
    ],
    [
      { ownershipError: new Error('Approved integration test runtime is unavailable') },
      'ownership',
      /runtime is unavailable/,
    ],
    [{ device: { state: 'Shutdown' } }, 'ownership', /not booted/],
    [{ device: { isAvailable: false } }, 'ownership', /not booted/],
    [{ springBoard: '-\t0\tcom.apple.SpringBoard\n' }, 'springboard', /not running/],
    [{ springBoard: '137\t1\tcom.apple.SpringBoard\n' }, 'springboard', /not running/],
    [
      { springBoard: springBoard + '300\t0\tcom.apple.SpringBoard\n' },
      'springboard',
      /not running/,
    ],
    [{ inventory: '{}' }, 'app-inventory', /inventory is unavailable/],
    [{ inventory: 'service unavailable' }, 'app-inventory', /inventory is unavailable/],
    [{ lintError: new Error('malformed app inventory') }, 'app-inventory', /malformed/],
    [
      { commandError: Object.assign(new Error('service failed'), { status: 9 }) },
      'app-inventory',
      { status: 9 },
    ],
  ]) {
    const value = sample(change);
    assert.throws(() => value.check(), error);
    assert.deepEqual(value.events.at(-1), { event: 'boot-migration-readiness-rejected', step });
  }
});

test('all readiness operations consume one bounded budget and late success fails closed', () => {
  const exhausted = sample({ advance: { ownership: 15_001 } });
  assert.throws(() => exhausted.check(), { code: 'ETIMEDOUT' });
  assert.deepEqual(exhausted.attempts, ['ownership']);
  const late = sample({ advance: { lint: 15_001 } });
  assert.throws(() => late.check(), { code: 'ETIMEDOUT' });
  assert.deepEqual(late.attempts, ['ownership', 'spawn', 'listapps', 'lint']);
});
