import { STORAGE_TABLES } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { createNativeProtectedDataWitness } from '../../storage/nativeProtectedData';
import { readInitialOverviewAllHistoryAbsence } from './overviewAllHistoryPresence';

jest.mock('../../storage/nativeProtectedData');

async function fixture() {
  const native = openSqliteTestDatabase(':memory:');
  const tables = [
    ...Object.values(STORAGE_TABLES).map(row => row.table),
    'manual_history_entries',
    'meal_entries',
  ];
  for (const table of tables)
    await native.database.execute(
      `CREATE TABLE ${table} (id TEXT PRIMARY KEY)`,
    );
  const database = guardedNativeDatabase(native.database);
  const signal = new AbortController();
  let loss = () => {};
  jest.mocked(createNativeProtectedDataWitness).mockReturnValue({
    isForeground: () => true,
    readAvailability: async () => true,
    confirmAvailable: async () => true,
    subscribeToLoss: callback => {
      loss = callback;
      return () => {};
    },
  });
  return {
    database,
    tables,
    signal,
    loseProtection: () => loss(),
    close: () => {
      signal.abort();
      native.close();
    },
  };
}

test.each(['write', 'lock'] as const)(
  'the empty proof follows data changes only: %s',
  async cause => {
    const f = await fixture();
    const publish = jest.fn();
    try {
      await readInitialOverviewAllHistoryAbsence(
        f.database,
        f.signal.signal,
        () => true,
        publish,
      );
      const proof = publish.mock.calls[0]?.[0] as (() => boolean) | undefined;
      expect(proof?.()).toBe(true);
      if (cause === 'write') {
        const dispatched = f.database.execute(
          "INSERT INTO manual_history_entries VALUES ('synthetic')",
        );
        expect(proof?.()).toBe(false);
        await dispatched;
      } else {
        f.loseProtection();
        expect(proof?.()).toBe(true);
        expect(publish).toHaveBeenCalledTimes(1);
        return;
      }
      expect(proof?.()).toBe(false);
      expect(publish.mock.calls.at(-1)).toEqual([]);
      expect(publish).toHaveBeenCalledTimes(2);
    } finally {
      f.close();
    }
  },
);

test('a hit in any source lane or missing schema stays unknown', async () => {
  const f = await fixture();
  try {
    for (const table of f.tables) {
      await f.database.execute(`INSERT INTO ${table} VALUES ('synthetic')`);
      const publish = jest.fn();
      await readInitialOverviewAllHistoryAbsence(
        f.database,
        f.signal.signal,
        () => true,
        publish,
      );
      expect(publish.mock.calls).toEqual([[]]);
      await f.database.execute(`DELETE FROM ${table}`);
    }
    await f.database.execute('DROP TABLE meal_entries');
    const publish = jest.fn();
    await readInitialOverviewAllHistoryAbsence(
      f.database,
      f.signal.signal,
      () => true,
      publish,
    );
    expect(publish.mock.calls).toEqual([[]]);
  } finally {
    f.close();
  }
});
