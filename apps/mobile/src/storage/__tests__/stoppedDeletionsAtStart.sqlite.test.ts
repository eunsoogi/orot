import type { DB } from '../officialDatabaseClient';
import type { NativeSettledTransaction } from '../nativeTransactionSettlement';
import { runMigrations, type SqlValue } from '@orot/storage';
import { withDatabasePath } from '../../../test-support/withMigratedDatabase';
import { createDietRepository } from '../../diet/dietRepository';
import {
  fakeNative,
  preparedPhoto,
} from '../../diet/testSupport/dietTestSupport';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { secureDatabaseOpenFixture } from '../testSupport/secureDatabaseOpenFixture';
// This fixture owns a real SQLite driver, not the default empty Diet mock.
jest.unmock('../../diet/localDietRepository');
const mockWitness = jest.fn();
const mockMealNative = jest.fn();
const mockDiscardPhoto = jest.fn();
jest.mock('../../diet/mealPhotoNative', () => ({
  ...jest.requireActual('../../diet/mealPhotoNative'),
  mealPhotoNative: () => mockMealNative(),
}));
jest.mock('../../medicalDocuments/discardConfirmedConversationPhoto', () => ({
  discardConfirmedConversationPhoto: (source: string) =>
    mockDiscardPhoto(source),
}));
jest.mock('../nativeProtectedData', () => ({
  ...jest.requireActual('../nativeProtectedData'),
  createNativeProtectedDataWitness: () => mockWitness(),
}));
const settle = async () => {
  for (let turn = 0; turn < 50; turn++)
    await new Promise<void>(resolve => setImmediate(() => resolve()));
};
/** Use the same real SQLite/native-settlement-shaped host adapter at each first open. */
async function openAtStart(sql: ReturnType<typeof openSqliteTestDatabase>) {
  const { storage, open, openNative } = secureDatabaseOpenFixture();
  const statements: string[] = [];
  let closed = false;
  const close = async () => {
    if (!closed) sql.close();
    closed = true;
  };
  const publish = jest.fn(() => !closed);
  const transactionWithSettlement: NativeSettledTransaction = async (
    operation,
    observe,
  ) => {
    await sql.database.transaction(tx =>
      operation({
        ...tx,
        execute: (query, values) => {
          statements.push(query);
          return tx.execute(query, values);
        },
      }),
    );
    observe('committed');
  };
  const connection = {
    ...sql.database,
    execute(query: string, values?: SqlValue[]) {
      statements.push(query);
      return sql.database.execute(query, values);
    },
    transactionWithSettlement,
    selectOwnedTransactions: () => {},
    closeAsync: close,
    closeOwnedPhysical: close,
  } as unknown as DB;
  openNative.mockResolvedValue({
    connection,
    isCurrent: () => !closed,
    publish,
    releaseAfterClose: () => closed,
  });
  const records = await storage.openLocalStorage();
  const owner = await storage.openLocalAgentMemoryDatabase();
  expect(open).not.toHaveBeenCalled();
  expect(openNative).toHaveBeenCalledTimes(1);
  expect(publish).toHaveBeenCalledTimes(1);
  expect(storage.isCurrentLocalAgentMemoryDatabase(owner)).toBe(true);
  expect(storage.isCurrentLocalRecordRepository(records)).toBe(true);
  const { settleStoppedDeletions } =
    require('../../memory/finishStoppedDeletions') as typeof import('../../memory/finishStoppedDeletions');
  return { statements, settleStoppedDeletions };
}
async function start(
  confirmAvailable: (() => Promise<boolean>) | null,
  wait = true,
) {
  mockWitness.mockReturnValue(
    confirmAvailable && { confirmAvailable, subscribeToLoss: () => () => {} },
  );
  const fake = fakeNative();
  mockMealNative.mockReturnValue(fake.native);
  const sql = openSqliteTestDatabase(':memory:');
  try {
    let statements!: string[];
    await jest.isolateModulesAsync(async () => {
      const opened = await openAtStart(sql);
      statements = opened.statements;
      if (wait) await opened.settleStoppedDeletions();
      else await settle();
    });
    return statements;
  } finally {
    sql.close();
  }
}
const looksForStopped = (query: string) =>
  query.includes('typed_deletion_markers m') &&
  query.includes('agent_memory_removed_sources r');
test('a start without a stopped deletion scans exactly once and never removes rows', async () => {
  const without = await start(null);
  const usual = await start(async () => true);
  expect(without.filter(looksForStopped)).toEqual([]);
  expect(usual.filter(looksForStopped)).toHaveLength(1);
  expect(
    usual.filter(query =>
      /^DELETE FROM (meal_entries|conversation_artifact_sessions)/i.test(
        query.trim(),
      ),
    ),
  ).toEqual([]);
  // New legacy families are checked at protected first open, even when no row needs removal.
  expect(
    usual.filter(query =>
      /SELECT 1 FROM meal_entries WHERE deleted_at IS NOT NULL LIMIT 1/.test(
        query,
      ),
    ),
  ).toHaveLength(1);
});
test('the start does not wait for it', async () => {
  // The answer about the lock never comes, and the storage still opens.
  const statements = await start(() => new Promise(() => {}), false);
  expect(statements.filter(looksForStopped)).toEqual([]);
});
test.each([true, false])(
  'first protected opening removes legacy deleted meals and hidden conversations (%s available)',
  async initiallyAvailable =>
    withDatabasePath(true, async filename => {
      let sql = openSqliteTestDatabase(filename);
      const fake = fakeNative();
      const old = preparedPhoto('a');
      const kept = preparedPhoto('b');
      const files = new Set(['12345678-1234-4234-8234-123456789ab1']);
      const photo = [...files][0]!;
      mockMealNative.mockReturnValue(fake.native);
      mockDiscardPhoto.mockImplementation(async (id: string) => {
        expect(id).toBe(photo);
        files.delete(id);
        return true;
      });
      await runMigrations(sql.database);
      const repo = createDietRepository(async () => sql.database, fake.native);
      const archive = createConversationArtifactStorage(sql.database);
      fake.store(old.id, kept.id);
      await repo.saveDrafts(
        [
          { key: 'old', photos: [old] },
          { key: 'kept', photos: [kept] },
        ],
        (() => {
          let i = 0;
          return () => ['meal-old', 'meal-kept'][i++]!;
        })(),
        '2026-12-31T00:00:00.000Z',
      );
      // A genuine old schema row, including a future clock value and staged native file.
      await sql.database.execute(
        "UPDATE meal_entries SET deleted_at = '2027-01-01T00:00:00.000Z' WHERE id = 'meal-old'",
      );
      fake.files.delete(old.id);
      fake.hidden.add(old.id);
      const generation = await archive.currentGeneration();
      await archive.createSession('old-conversation', generation);
      await archive.createSession('kept-conversation', generation);
      await sql.database.execute(
        "INSERT INTO conversation_requests (id,session_id,session_version,question,created_at,status) VALUES ('old-turn','old-conversation',0,'','2026-12-31','interrupted')",
      );
      await sql.database.execute(
        "INSERT INTO conversation_request_sources(request_id,source_id) VALUES ('old-turn',?)",
        [photo],
      );
      await sql.database.execute(
        "UPDATE conversation_artifact_sessions SET hidden=1,version=1 WHERE id='old-conversation'",
      );
      sql.close();
      sql = openSqliteTestDatabase(filename);
      let available = initiallyAvailable;
      const listeners = new Set<{ lost: () => void; restored?: () => void }>();
      mockWitness.mockReturnValue({
        confirmAvailable: async () => available,
        subscribeToLoss(lost: () => void, restored?: () => void) {
          const entry = { lost, restored };
          listeners.add(entry);
          return () => listeners.delete(entry);
        },
      });
      const read = async (query: string) =>
        (await sql.database.execute(query)).rows;
      const rows = async () => ({
        meals: await read('SELECT id FROM meal_entries ORDER BY id'),
        sessions: await read(
          'SELECT id FROM conversation_artifact_sessions ORDER BY id',
        ),
      });
      try {
        await jest.isolateModulesAsync(async () => {
          const opened = await openAtStart(sql);
          await opened.settleStoppedDeletions();
          if (!initiallyAvailable) {
            expect(await rows()).toEqual({
              meals: [{ id: 'meal-kept' }, { id: 'meal-old' }],
              sessions: [
                { id: 'kept-conversation' },
                { id: 'old-conversation' },
              ],
            });
            expect(fake.hidden.has(old.id)).toBe(true);
            expect(files.has(photo)).toBe(true);
            available = true;
            [...listeners].forEach(entry => entry.restored?.());
            // The existing unlock listener queues the next finisher after the denied attempt.
            await Promise.resolve();
            await opened.settleStoppedDeletions();
          }
          expect(await rows()).toEqual({
            meals: [{ id: 'meal-kept' }],
            sessions: [{ id: 'kept-conversation' }],
          });
          expect(await read('SELECT id FROM meal_photos ORDER BY id')).toEqual([
            { id: kept.id },
          ]);
          expect(await read('SELECT id FROM conversation_requests')).toEqual(
            [],
          );
          expect(fake.hidden.has(old.id)).toBe(false);
          expect(fake.files.has(kept.id)).toBe(true);
          expect(files.has(photo)).toBe(false);
        });
      } finally {
        sql.close();
      }
    }),
);
