import type { SqlDatabase } from '@orot/storage';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { readProtectedMedicationMonth } from '../healthRecordsMedicationLibrary';

const mockAvailable = jest.fn();
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: () => ({
    bridgeAvailable: true,
    protectedDataAvailable: mockAvailable,
  }),
}));

const month = {
  fromInclusive: '2026-09-20T00:00:00Z',
  toInclusive: '2026-10-20T00:00:00Z',
  monthlyTakenOnly: true,
};
const row = {
  candidates: 0,
  unknown: 0,
  claimed: 0,
  medication_count: 0,
  medication_id: null,
};
function owner(onSelect?: (db: SqlDatabase) => Promise<void>) {
  const execute = jest.fn(async (query: string) => {
    if (/^SELECT/.test(query)) {
      await onSelect?.(db);
      return { rows: [row] };
    }
    return { rows: [] };
  });
  const db: SqlDatabase = guardedNativeDatabase<SqlDatabase>({
    execute,
    async transaction() {
      throw new Error('Read cannot write.');
    },
  });
  return { db, execute };
}

test('the month reads while a lock is reported, with no app protection sample', async () => {
  mockAvailable.mockReset().mockResolvedValue(false);
  const { db, execute } = owner();
  await expect(
    readProtectedMedicationMonth(month, async () => db),
  ).resolves.toBeDefined();
  expect(execute).toHaveBeenCalled();
  expect(mockAvailable).not.toHaveBeenCalled();
});

test('a real open failure stays a failure', async () => {
  await expect(
    readProtectedMedicationMonth(month, async () => {
      throw new Error('Synthetic open failure.');
    }),
  ).rejects.toThrow('Synthetic open failure.');
});

test('an unrelated committed write during the read keeps the month', async () => {
  let wrote = false;
  const { db } = owner(async database => {
    if (wrote) return;
    wrote = true;
    await database.execute('INSERT INTO conversation_events VALUES (?)', [
      'synthetic tool event',
    ]);
  });
  await expect(
    readProtectedMedicationMonth(month, async () => db),
  ).resolves.toBeDefined();
  expect(wrote).toBe(true);
});

test('a replaced database during the read retires the month', async () => {
  let current = true;
  const { db } = owner(async () => {
    current = false;
  });
  await expect(
    readProtectedMedicationMonth(
      month,
      async () => db,
      () => current,
    ),
  ).rejects.toThrow('were replaced');
});
