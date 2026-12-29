import type { DB } from '@op-engineering/op-sqlite';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { captureDisplayTransitions } from '../../../test-support/displayTransitions';
import { installConversationExecution } from '../../../test-support/installConversationExecution';
import type { NativeSettledTransaction } from '../nativeTransactionSettlement';
import { secureDatabaseOpenFixture } from './secureDatabaseOpenFixture';

/** The app's real encrypted-storage startup over host SQLite, on an iPhone that
 * the person can leave and lock. Host SQLite has no native protection number, so
 * this keeps one with the rule of `OrotSetCanonicalStartupProtected`: it moves
 * whenever access is lost or regained, and never returns to an earlier value.
 * The opened connection therefore stops being "current" for good at the first
 * departure, although the app keeps using it. */
export async function departingCanonicalDatabase() {
  const { storage, open, openNative } = secureDatabaseOpenFixture();
  const sqlite = openSqliteTestDatabase(':memory:');
  const statements: string[] = [];
  const display = captureDisplayTransitions();
  let unlocked = true;
  let away = false;
  let epoch = 1;
  const protect = () => {
    const available = unlocked && !away;
    if (Boolean(epoch % 2) !== available) epoch += 1;
  };
  const restoreModule = installConversationExecution(async () => unlocked, {
    encounterProtectedDataGeneration: async () =>
      unlocked && !away
        ? `00000000-0000-4000-8000-${String(epoch).padStart(12, '0')}`
        : null,
  });
  let observer: ((query: string) => void) | undefined;
  const record =
    <Args extends unknown[], Result>(
      execute: (query: string, ...args: Args) => Result,
    ) =>
    (query: string, ...args: Args) => {
      statements.push(query);
      observer?.(query);
      return execute(query, ...args);
    };
  const transactionWithSettlement: NativeSettledTransaction = async (
    operation,
    observe,
  ) => {
    await sqlite.database.transaction(tx =>
      operation({ ...tx, execute: record(tx.execute) }),
    );
    observe('committed');
  };
  const openedAt = epoch;
  const close = jest.fn(async () => sqlite.close());
  openNative.mockResolvedValue({
    connection: {
      ...sqlite.database,
      execute: record(sqlite.database.execute),
      selectOwnedTransactions: jest.fn(),
      closeOwnedPhysical: close,
      transactionWithSettlement,
    } as unknown as DB,
    isCurrent: () => epoch === openedAt,
    publish: () => true,
    releaseAfterClose: () => close.mock.calls.length > 0,
  });
  const records = await storage.openLocalStorage();
  const database = await storage.openLocalAgentMemoryDatabase();
  return {
    storage,
    records,
    database,
    /** Every statement that reached the connection, in order. */
    statements,
    /** Runs just before each statement, for a change in the middle of one. */
    onStatement(next: typeof observer) {
      observer = next;
    },
    /** The generic opener would hide the native number, so nothing may use it. */
    openedOnce: () =>
      open.mock.calls.length === 0 && openNative.mock.calls.length === 1,
    startupCurrent: () => epoch === openedAt,
    leave() {
      display.move('inactive');
      away = true;
      protect();
      display.move('background');
    },
    comeBack() {
      away = false;
      protect();
      display.move('active');
    },
    lock() {
      unlocked = false;
      protect();
      display.lock();
    },
    unlock() {
      unlocked = true;
      protect();
      display.unlock();
    },
    close() {
      restoreModule();
      display.restore();
      if (close.mock.calls.length === 0) sqlite.close();
    },
  };
}
export type DepartingCanonicalDatabase = Awaited<
  ReturnType<typeof departingCanonicalDatabase>
>;
