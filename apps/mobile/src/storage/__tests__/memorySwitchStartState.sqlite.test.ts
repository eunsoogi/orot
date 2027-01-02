import '../../../test-support/mocks/memoryDatabase';
import '../../../test-support/mocks/typedDeviceKeychain';
import { createRecordRepository } from '@orot/storage';
import { withMigratedConnection } from '../../../test-support/withMigratedDatabase';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createConversationMemorySwitch } from '../conversationMemorySwitch';
import {
  keychain,
  off,
  on,
  otherEpoch,
  state,
} from '../testSupport/memorySwitches';

// Each stored state of the switch, and whether links are kept.
test.each([
  ['never set', undefined, undefined, 'off'],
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
] as const)('the report-link switch: %s', async (_name, row, key, expected) => {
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

test('the person can turn a switch on again after turning it off', async () => {
  const f = await state(off, { status: 'revoked' });
  expect(await f.turnOn()).toBe(true);
  expect(await f.settings()).toBe('on');
  expect(await f.saves()).toBe(true);
});

test('erasing all data does not turn the memory switch on that was turned off', async () => {
  const sqlite = openSqliteTestDatabase(':memory:');
  await withMigratedConnection(sqlite, async () => {
    await createConversationMemorySwitch(sqlite.database).revoke();
    await createRecordRepository(sqlite.database).deleteAllLocalData();
    expect(await createConversationMemorySwitch(sqlite.database).read()).toBe(
      'off',
    );
  });
});
