import { createRecordRepository, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { mockNativeModulePerTest } from '../../../test-support/installNativeModule';
import {
  isCurrentLocalRecordRepository,
  openLocalStorage,
} from '../../storage/secureDatabase';
import {
  closedHealthMonthChartProtection,
  openOwnedHealthMonthChart,
} from '../ownedHealthMonthChart';

jest.mock('../../storage/secureDatabase', () => ({
  isCurrentLocalRecordRepository: jest.fn(),
  openLocalStorage: jest.fn(),
}));
const native = mockNativeModulePerTest('ConversationExecutionModule');
const original = '00000000-0000-0000-0000-000000000001';
const replacement = '00000000-0000-0000-0000-000000000002';
const window = {
  fromInclusive: '2026-11-01T00:00:00.000Z',
  toInclusive: '2026-11-30T12:00:00.000Z',
};
beforeEach(() => jest.resetAllMocks());

test('owned read is exact current SQLite repository; a missed lock/unlock cannot reauthorize the retry', async () => {
  const opened = openSqliteTestDatabase(':memory:');
  try {
    await runMigrations(opened.database);
    const repository = createRecordRepository(opened.database);
    let generation = original;
    let current = true;
    native({ encounterProtectedDataGeneration: async () => generation });
    jest.mocked(openLocalStorage).mockResolvedValue(repository);
    jest
      .mocked(isCurrentLocalRecordRepository)
      .mockImplementation(value => value === repository && current);
    const read = jest.spyOn(repository, 'listHealthObservationMonthChart');
    const lease = await openOwnedHealthMonthChart('steps', window, () => true);
    if (!lease || typeof lease === 'symbol')
      throw new Error('Expected enrolled local chart owner');
    expect(await lease.read()).toEqual({ kind: 'quantity', rows: [] });
    expect(read).toHaveBeenCalledWith('steps', window);
    expect(await lease.confirm(() => true)).toBe(true);
    generation = replacement;
    expect(await lease.confirm(() => true)).toBe(false);
    generation = original;
    expect(await lease.confirm(() => true)).toBe(false);
    current = false;
    expect(lease.current()).toBe(false);
    expect(openLocalStorage).toHaveBeenCalledTimes(1);
  } finally {
    opened.close();
  }
});

test.each([false, true, null])(
  'only a native closed snapshot can classify a denied generation (%s)',
  async available => {
    native({
      encounterProtectedDataGeneration: async () => null,
      protectedDataAvailable: async () => available,
      addListener() {},
      removeListeners() {},
    });
    expect(await openOwnedHealthMonthChart('steps', window, () => true)).toBe(
      available === false ? closedHealthMonthChartProtection : undefined,
    );
    expect(openLocalStorage).not.toHaveBeenCalled();
  },
);
