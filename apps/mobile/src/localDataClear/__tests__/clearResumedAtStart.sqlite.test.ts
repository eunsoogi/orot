import type { DB } from '@op-engineering/op-sqlite';
import { LOCAL_DATA_CLEAR_CHECKPOINT } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { mockNativeModulePerTest } from '../../../test-support/installNativeModule';
import { withReopenableDatabase } from '../../../test-support/withMigratedDatabase';
import {
  isCalendarImportOff,
  storeCalendarImportOff,
} from '../../calendar/calendarImportSwitch';
import type { NativeSettledTransaction } from '../../storage/nativeTransactionSettlement';
import { secureDatabaseOpenFixture } from '../../storage/testSupport/secureDatabaseOpenFixture';
import { installNotificationDevice } from '../testSupport/notificationDevice';
import {
  everythingUnfinished,
  readUnfinishedClear,
  writeUnfinishedClear,
} from '../clearMarker';

const installRecorder = mockNativeModulePerTest('RecordingModule');

/** The app closed right after the records were deleted. Whoever opens the
 * database next gets it only when the rest is done. */
test('opening the database first finishes a clear that was cut off', () =>
  withReopenableDatabase(async fixture => {
    await writeUnfinishedClear(fixture.database, everythingUnfinished);
    await storeCalendarImportOff(fixture.database);
    fixture.disconnect();

    const { storage, open, openNative } = secureDatabaseOpenFixture();
    const connections: ReturnType<typeof openSqliteTestDatabase>[] = [];
    const statements: string[] = [];
    openNative.mockResolvedValue(undefined);
    open.mockImplementation(() => {
      const sql = openSqliteTestDatabase(fixture.filename);
      connections.push(sql);
      let closed = false;
      const transactionWithSettlement: NativeSettledTransaction = async (
        operation,
        observe,
      ) => {
        await sql.database.transaction(operation);
        observe('committed');
      };
      return {
        ...sql.database,
        execute: (query: string, params?: never[]) => {
          statements.push(query);
          return sql.database.execute(query, params);
        },
        selectOwnedTransactions: jest.fn(),
        closeOwnedPhysical: async () => {
          if (!closed) await sql.close();
          closed = true;
        },
        transactionWithSettlement,
      } as unknown as DB;
    });

    const files = new Set(['support/Recordings/synthetic.m4a']);
    let canRemove = false;
    const removeLocalDataFiles = jest.fn(
      async (_paths: readonly string[] | null) => {
        if (!canRemove) throw new Error('Synthetic protected files.');
        files.clear();
        return [];
      },
    );
    installRecorder({ removeLocalDataFiles });
    const { device, uninstall } = installNotificationDevice();
    device.scheduled = 'synthetic reminder';
    try {
      // While the files cannot be handled, nothing may read or save.
      await expect(storage.openLocalStorage()).rejects.toThrow(
        'Synthetic protected files.',
      );
      canRemove = true;
      const opened = await storage.openLocalStorage();
      expect(removeLocalDataFiles).toHaveBeenLastCalledWith(null);
      expect(files.size).toBe(0);
      expect(device.scheduled).toBeNull();
      expect(statements).toContain('VACUUM');
      expect(isCalendarImportOff()).toBe(true);
      const database = await storage.openLocalAgentMemoryDatabase();
      expect(await readUnfinishedClear(database)).toBeUndefined();
      expect(await opened.list('source_record')).toEqual([]);
      const { rows } = await database.execute(
        'SELECT count(*) AS n FROM healthkit_sync_checkpoints WHERE checkpoint_key = ?',
        [LOCAL_DATA_CLEAR_CHECKPOINT],
      );
      expect(rows).toEqual([{ n: 0 }]);
    } finally {
      uninstall();
      for (const { close } of connections)
        await Promise.resolve()
          .then(close)
          .catch(() => undefined);
    }
  }));
