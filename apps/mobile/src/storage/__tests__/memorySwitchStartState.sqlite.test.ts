import '../../../test-support/mocks/memoryDatabase';
import '../../../test-support/mocks/typedDeviceKeychain';
import { createRecordRepository } from '@orot/storage';
import { withMigratedConnection } from '../../../test-support/withMigratedDatabase';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { setupMemoryEnrollments } from '../ordinaryConversationMemoryEnrollment';
import {
  keychain,
  off,
  on,
  onPermissionWrite,
  otherEpoch,
  start,
  state,
} from '../testSupport/memorySwitches';

// Each stored state of the switch, and whether it saves without asking.
test.each([
  ['never set', undefined, undefined, 'on'],
  ['turned on', on, { status: 'active' }, 'on'],
  ['turned off', off, { status: 'revoked' }, 'off'],
  ['turning on was interrupted', undefined, { status: 'suspended' }, 'off'],
  ['reinstalled after on', undefined, { status: 'active' }, 'unavailable'],
  ['reinstalled after off', undefined, { status: 'revoked' }, 'off'],
  [
    'off in the database, on in the Keychain',
    off,
    { status: 'active' },
    'unavailable',
  ],
  ['another iPhone, backup of on', on, undefined, 'unavailable'],
  ['another iPhone, backup of off', off, undefined, 'off'],
  [
    'same iPhone, older permission',
    on,
    { status: 'active', generation: otherEpoch },
    'unavailable',
  ],
  [
    'same iPhone, backup of on, turned off since',
    on,
    { status: 'revoked', generation: otherEpoch },
    'unavailable',
  ],
] as const)(
  'the switch that starts on: %s',
  async (_name, row, key, expected) => {
    const f = await state(row, key);
    const before = [await f.row(), f.key()];
    expect(await f.settings()).toBe(expected);
    // Showing the setting decides nothing and writes nothing.
    expect([await f.row(), f.key()]).toEqual(before);
    expect(await f.saves()).toBe(expected === 'on');
    if (expected !== 'on') expect([await f.row(), f.key()]).toEqual(before);
    f.restart();
    expect(await f.settings()).toBe(expected);
    expect(await f.saves()).toBe(expected === 'on');
  },
);

test.each(['authored-note', 'reply-preferences'] as const)(
  'another switch keeps its default when it was never set: %s',
  async scope => {
    const f = await state(undefined, undefined, scope);
    expect(await f.settings()).toBe('off');
    expect(await f.saves()).toBe(false);
    expect([await f.row(), f.key()]).toEqual([undefined, undefined]);
  },
);

test('the first use writes the permission once, also for uses at one time', async () => {
  const f = await state();
  const uses = await Promise.all([f.use(), f.use()]);
  expect(uses.map(use => use?.isCurrent())).toEqual([true, true]);
  expect(await f.row()).toMatchObject({ enabled: 1, generation: 1 });
  expect(f.key()).toBe('active');
  expect(await f.saves()).toBe(true);
  expect(await f.row()).toMatchObject({ generation: 1 });
});

test('turning the switch off before any use stays off, also on another iPhone', async () => {
  const f = await state();
  expect(await f.turnOff()).toBe(true);
  expect(await f.settings()).toBe('off');
  expect(await f.row()).toEqual({
    enabled: 0,
    generation: 1,
    device_epoch: null,
  });
  f.restart();
  expect(await f.saves()).toBe(false);
  // The backup carries the row and never the Keychain item.
  keychain.clear();
  f.restart();
  expect(await f.settings()).toBe('off');
  expect(await f.saves()).toBe(false);
});

test.each(['suspended', 'active'] as const)(
  'turning the switch off while the first use writes "%s" wins',
  async moment => {
    const f = await state();
    let turningOff: Promise<boolean> | undefined;
    onPermissionWrite(status => {
      if (status === moment) turningOff ??= f.turnOff();
    });
    expect(await f.use()).toBeUndefined();
    expect(await turningOff).toBe(true);
    expect(f.key()).toBe('revoked');
    expect(await f.row()).toMatchObject({ enabled: 0 });
    expect(await f.settings()).toBe('off');
    expect(await f.saves()).toBe(false);
    f.restart();
    expect(await f.settings()).toBe('off');
    expect(await f.saves()).toBe(false);
  },
);

test('a use that starts while the person turns the switch off saves nothing', async () => {
  const f = await state();
  const turningOff = f.turnOff();
  expect(await f.use()).toBeUndefined();
  expect(await turningOff).toBe(true);
  expect(await f.settings()).toBe('off');
  expect(await f.saves()).toBe(false);
});

test.each(['suspended', 'active'] as const)(
  'a first use that ends before it writes "%s" leaves no permission',
  async moment => {
    const f = await state();
    onPermissionWrite(status => {
      if (status === moment) throw new Error('Synthetic Keychain failure');
    });
    expect(await f.use()).toBeUndefined();
    onPermissionWrite(() => {});
    f.restart();
    // Nothing was written before the first write, so it is still never set.
    expect(await f.settings()).toBe(
      moment === 'suspended' ? 'on' : 'unavailable',
    );
    expect(await f.saves()).toBe(moment === 'suspended');
  },
);

test('the person can turn a switch on again after turning it off', async () => {
  const f = await state(off, { status: 'revoked' });
  expect(await f.turnOn()).toBe(true);
  expect(await f.settings()).toBe('on');
  expect(await f.saves()).toBe(true);
});

test('erasing all data does not turn a switch on that was turned off', async () => {
  const sqlite = openSqliteTestDatabase(':memory:');
  await withMigratedConnection(sqlite, async () => {
    await setupMemoryEnrollments(sqlite.database);
    const owner = start('authored-routine', sqlite.database);
    await (await owner.openOwner()).revoke();
    await createRecordRepository(sqlite.database).deleteAllLocalData();
    expect(await owner.readSettings((await owner.openOwner()) as never)).toBe(
      'off',
    );
    expect(await owner.captureAdmission()).toBeUndefined();
  });
});
