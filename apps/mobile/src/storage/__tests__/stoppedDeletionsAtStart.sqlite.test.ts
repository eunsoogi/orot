import type { DB } from '@op-engineering/op-sqlite';
import type { SqlValue } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { freshSecureDatabaseOpenFixture } from '../testSupport/secureDatabaseOpenFixture';

const mockWitness = jest.fn();
jest.mock('../nativeProtectedData', () => ({
  ...jest.requireActual('../nativeProtectedData'),
  createNativeProtectedDataWitness: () => mockWitness(),
}));

const settle = async () => {
  for (let turn = 0; turn < 50; turn++)
    await new Promise<void>(resolve => setImmediate(() => resolve()));
};

/** Every SQL statement of one start of the app over an empty database. */
async function start(confirmAvailable: (() => Promise<boolean>) | null) {
  mockWitness.mockReturnValue(
    confirmAvailable && { confirmAvailable, subscribeToLoss: () => () => {} },
  );
  const { storage, open } = freshSecureDatabaseOpenFixture();
  const sql = openSqliteTestDatabase(':memory:');
  const statements: string[] = [];
  const execute = (query: string, values?: SqlValue[]) => {
    statements.push(query);
    return sql.database.execute(query, values);
  };
  open.mockReturnValue({
    ...sql.database,
    execute,
    transactionWithSettlement: async (
      operation: Parameters<typeof sql.database.transaction>[0],
      observe: (outcome: string) => void,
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
    },
    selectOwnedTransactions: () => {},
    closeAsync: async () => sql.close(),
    closeOwnedPhysical: async () => sql.close(),
  } as unknown as DB);
  await storage.openLocalStorage();
  await settle();
  sql.close();
  return statements;
}

const looksForStopped = (query: string) =>
  query.includes('typed_deletion_markers m') &&
  query.includes('agent_memory_removed_sources r');

/** The start also removes the earlier texts that an undo no longer needs. */
const looksForOldTexts = (query: string) =>
  query.includes('FROM conversation_changes WHERE undoable = 1');

test('a start without a stopped deletion runs one more query', async () => {
  const without = await start(null);
  const usual = await start(async () => true);
  expect(without.filter(looksForStopped)).toEqual([]);
  expect(usual.filter(looksForStopped)).toHaveLength(1);
  expect(usual.filter(looksForOldTexts)).toHaveLength(1);
  // Those old texts take this query and the check that their table exists.
  expect(usual).toHaveLength(without.length + 1 + 2);
});

test('the start does not wait for it', async () => {
  // The answer about the lock never comes, and the storage still opens.
  const statements = await start(() => new Promise(() => {}));
  expect(statements.filter(looksForStopped)).toEqual([]);
});
