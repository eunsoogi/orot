import type { NativeSettledTransaction } from '../nativeTransactionSettlement';
import type { DB } from '@op-engineering/op-sqlite';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';

jest.mock('@op-engineering/op-sqlite', () => ({
  IOS_LIBRARY_PATH: 'synthetic-library',
  isSQLCipher: () => true,
  open: jest.fn(),
}));
jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: {
    WHEN_UNLOCKED: 'unlocked',
    WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'this-device',
  },
  getGenericPassword: jest.fn(async ({ service }: { service: string }) =>
    service.includes('initialization')
      ? { username: 'state', password: 'ready' }
      : { username: 'database', password: 'a'.repeat(64) },
  ),
  setGenericPassword: jest.fn(async () => true),
}));
jest.mock('../../backup/nativeBackupMigration', () => ({
  getDatabaseFileState: jest.fn(async () => 'present'),
  isDatabaseKeyBackupEligible: jest.fn(async () => false),
  migrateDatabaseKeyForBackup: jest.fn(async () => {}),
}));
let mockFailPostOpen = true;
jest.mock('../visitQuestionPeriods', () => {
  const actual = jest.requireActual('../visitQuestionPeriods');
  return {
    ...actual,
    async setupVisitQuestionPeriods(...args: unknown[]) {
      if (mockFailPostOpen) {
        mockFailPostOpen = false;
        throw new Error('Synthetic post-open setup failure.');
      }
      return actual.setupVisitQuestionPeriods(...args);
    },
  };
});

function freshFixture() {
  let result!: {
    storage: typeof import('../secureDatabase');
    open: jest.MockedFunction<typeof import('@op-engineering/op-sqlite').open>;
  };
  mockFailPostOpen = true;
  jest.isolateModules(() => {
    result = {
      storage:
        require('../secureDatabase') as typeof import('../secureDatabase'),
      open: jest.mocked(
        (
          require('@op-engineering/op-sqlite') as typeof import('@op-engineering/op-sqlite')
        ).open,
      ),
    };
  });
  return result;
}

test.each([
  ['post-open setup', 'closes'],
  ['post-open setup', 'refuses-to-close'],
  ['initial SQL', 'closes'],
  ['initial SQL', 'refuses-to-close'],
] as const)(
  'a failed canonical open never overlaps its replacement: %s, %s',
  async (stage, mode) => {
    const { storage, open } = freshFixture();
    let release!: () => void;
    let reached!: () => void;
    const waiting = new Promise<void>(resolve => {
      reached = resolve;
    });
    const held = new Promise<void>(resolve => {
      release = resolve;
    });
    if (stage === 'initial SQL') mockFailPostOpen = false;
    let failInitialSQL = stage === 'initial SQL';
    const failureMessage =
      stage === 'initial SQL'
        ? 'Synthetic initial SQL failure.'
        : 'Synthetic post-open setup failure.';
    const handles: Array<{
      close: ReturnType<typeof jest.fn>;
      cleanup(): void;
    }> = [];
    let live = 0;
    let peak = 0;
    open.mockImplementation(() => {
      const sql = openSqliteTestDatabase(':memory:');
      let closed = false;
      live++;
      peak = Math.max(peak, live);
      const cleanup = () => {
        if (closed) return;
        closed = true;
        sql.close();
        live--;
      };
      let retirement: Promise<void> | undefined;
      const close = jest.fn(() => {
        return (retirement ??= (async () => {
          reached();
          await held;
          if (mode === 'refuses-to-close')
            throw new Error('Synthetic close failure.');
          cleanup();
        })());
      });
      handles.push({ close, cleanup });
      const transactionWithSettlement: NativeSettledTransaction = async (
        operation,
        observe,
      ) => {
        try {
          await sql.database.transaction(operation);
          observe('committed');
        } catch (error) {
          observe('unconfirmed');
          throw error;
        }
      };
      return {
        ...sql.database,
        execute: (...args: Parameters<typeof sql.database.execute>) => {
          if (failInitialSQL) {
            failInitialSQL = false;
            return Promise.reject(new Error(failureMessage));
          }
          return sql.database.execute(...args);
        },
        transactionWithSettlement,
        selectOwnedTransactions: () => {},
        closeAsync: close,
        closeOwnedPhysical: close,
      } as unknown as DB;
    });
    try {
      const failing = storage.openLocalAgentMemoryDatabase();
      await waiting;
      const concurrent = storage.openLocalAgentMemoryDatabase();
      expect(open).toHaveBeenCalledTimes(1);
      release();
      await expect(Promise.allSettled([failing, concurrent])).resolves.toEqual([
        {
          status: 'rejected',
          reason: expect.objectContaining({
            message: failureMessage,
          }),
        },
        {
          status: 'rejected',
          reason: expect.objectContaining({
            message: failureMessage,
          }),
        },
      ]);
      if (mode === 'refuses-to-close') {
        await expect(storage.openLocalAgentMemoryDatabase()).rejects.toThrow(
          failureMessage,
        );
        expect(open).toHaveBeenCalledTimes(1);
        expect(handles[0]?.close).toHaveBeenCalledTimes(
          stage === 'initial SQL' ? 2 : 1,
        );
        return;
      }
      const [first, second] = await Promise.all([
        storage.openLocalAgentMemoryDatabase(),
        storage.openLocalAgentMemoryDatabase(),
      ]);
      expect(first).toBe(second);
      expect(storage.isCurrentLocalAgentMemoryDatabase(first)).toBe(true);
      expect(Object.keys(first).sort()).toEqual(['execute', 'transaction']);
      expect(open).toHaveBeenCalledTimes(2);
      expect({
        peak,
        firstRetired: handles[0]?.close.mock.calls.length,
        currentAlive: handles[1]?.close.mock.calls.length === 0,
      }).toEqual({
        peak: 1,
        firstRetired: stage === 'initial SQL' ? 2 : 1,
        currentAlive: true,
      });
    } finally {
      release();
      for (const handle of handles) handle.cleanup();
    }
  },
);
