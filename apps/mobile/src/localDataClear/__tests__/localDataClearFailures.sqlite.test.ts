import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/localAndMemoryStorage';
import { LOCAL_DATA_CLEAR_CHECKPOINT, type SqlDatabase } from '@orot/storage';
import { isCalendarImportOff } from '../../calendar/calendarImportSwitch';
import { areHealthImportsOff } from '../../healthkit/healthImportRetirement';
import { removeAllLocalDataWithMemory } from '../../memory/removeAllLocalDataWithMemory';
import { finishLocalDataClear } from '../finishLocalDataClear';
import {
  duringLocalActivity,
  isClearingLocalData,
  notePendingAllFiles,
} from '../localDataClearActivity';
import { readUnfinishedClear } from '../clearMarker';
import { resumeLocalDataClear } from '../resumeLocalDataClear';
import {
  clearedFiles,
  failingDatabase,
  readCommitted,
  serveLocalDatabase,
  withSeededLocalData,
} from '../testSupport/localDataClearFixture';

/** Taking down and putting back the guards are the same two statements for
 * each of them, so a sample of those is enough. */
const TRIGGER_STEP = 61;

/** One row count for records, memory and conversations alike. */
const present = async (database: SqlDatabase) => {
  const { rows } = await database.execute(
    `SELECT (SELECT count(*) FROM source_records) AS records,
            (SELECT count(*) FROM agent_memory_records) AS memory,
            (SELECT count(*) FROM conversation_artifacts) AS conversations,
            (SELECT count(*) FROM sqlite_master WHERE type = 'trigger') AS guards,
            (SELECT count(*) FROM healthkit_sync_checkpoints
             WHERE checkpoint_key = '${LOCAL_DATA_CLEAR_CHECKPOINT}') AS unfinished`,
  );
  return rows[0] as Record<string, number>;
};

test('a failure at any statement of the deletion keeps everything', () =>
  withSeededLocalData(async ({ database, filename }) => {
    const before = await present(database);
    const files = clearedFiles();
    const failAt = async (fails: (query: string, at: number) => boolean) => {
      const failing = failingDatabase(database, fails);
      serveLocalDatabase(failing.database);
      await expect(
        removeAllLocalDataWithMemory({ removeFiles: files.remove }),
      ).rejects.toThrow('Synthetic storage failure.');
      expect(await readCommitted(filename, present)).toEqual(before);
      expect(areHealthImportsOff() || isCalendarImportOff()).toBe(false);
      return failing.statements;
    };
    // Failing the commit itself also shows every statement that comes first.
    const statements = await failAt(query => query === 'COMMIT');
    const end = statements.indexOf('COMMIT');
    expect(end).toBeGreaterThan(before.guards! * 2);
    const points = [...Array(end).keys()].filter(
      at => !/ TRIGGER /u.test(statements[at]!) || at % TRIGGER_STEP === 0,
    );
    for (const point of points) await failAt((_, at) => at === point);
    expect(files.remove).not.toHaveBeenCalled();
    expect(files.present.size).toBe(3);

    serveLocalDatabase(database);
    await removeAllLocalDataWithMemory({ removeFiles: files.remove });
    expect(await present(database)).toMatchObject({
      records: 0,
      memory: 0,
      conversations: 0,
      guards: before.guards,
    });
  }));

test('a commit whose answer is lost still counts as a deletion', () =>
  withSeededLocalData(async ({ database }) => {
    const probe = failingDatabase(database);
    const files = clearedFiles();
    serveLocalDatabase({
      ...probe.database,
      transaction: async operation => {
        await database.transaction(operation);
        throw new Error('Synthetic lost answer.');
      },
    });
    await expect(
      removeAllLocalDataWithMemory({ removeFiles: files.remove }),
    ).resolves.toEqual({ files: 'removed' });
    expect(files.present.size).toBe(0);
    expect(await present(database)).toMatchObject({
      records: 0,
      memory: 0,
      unfinished: 0,
    });
  }));

test('a failure after the deletion is finished when the app opens again', () =>
  withSeededLocalData(async fixture => {
    const { database } = fixture;
    // Learn how many steps follow the deletion, then stop at each of them.
    const observed = failingDatabase(database);
    serveLocalDatabase(observed.database);
    await removeAllLocalDataWithMemory({ removeFiles: clearedFiles().remove });
    const steps = observed.statements.slice(
      observed.statements.indexOf('COMMIT') + 1,
    );
    expect(steps.map(step => step.trim().split(/\s/u)[0])).toEqual([
      'SELECT',
      'INSERT',
      'VACUUM',
      'PRAGMA',
      'DELETE',
    ]);
    const marker = JSON.stringify({ files: 'all', compact: true });
    for (let at = -1; at < steps.length; at++) {
      const context = at < 0 ? 'file removal' : steps[at]!;
      await fixture.database.execute(
        "INSERT INTO healthkit_sync_checkpoints (checkpoint_key, value, updated_at) VALUES (?, ?, '')",
        [LOCAL_DATA_CLEAR_CHECKPOINT, marker],
      );
      const files = clearedFiles();
      const stopped = failingDatabase(
        fixture.database,
        (_, step) => step === at,
      );
      const first =
        at < 0
          ? () => Promise.reject(new Error('Synthetic file failure.'))
          : files.remove;
      await finishLocalDataClear(stopped.database, first).catch(() => true);

      fixture.reopen();
      await finishLocalDataClear(fixture.database, files.remove);
      expect([context, files.present.size]).toEqual([context, 0]);
      expect([context, (await present(fixture.database)).unfinished]).toEqual([
        context,
        0,
      ]);
    }
  }));

test('files that cannot be removed yet go at the next start, and only they', () =>
  withSeededLocalData(async fixture => {
    const files = clearedFiles(['meal.jpg']);
    await expect(
      removeAllLocalDataWithMemory({ removeFiles: files.remove }),
    ).resolves.toEqual({ files: 'pending' });
    expect([...files.present]).toEqual(['meal.jpg']);
    // Saved after the clear: the next start must not take it for a leftover.
    files.present.add('new-recording.m4a');

    fixture.reopen();
    await expect(
      finishLocalDataClear(fixture.database, files.remove),
    ).resolves.toBe(true);
    expect(files.present.size).toBe(2);

    files.held.clear();
    fixture.reopen();
    await expect(
      finishLocalDataClear(fixture.database, files.remove),
    ).resolves.toBe(false);
    expect([...files.present]).toEqual(['new-recording.m4a']);
    expect((await present(fixture.database)).unfinished).toBe(0);
  }));

test('says so when no file could be handled at all', () =>
  withSeededLocalData(async ({ database }) => {
    await expect(
      removeAllLocalDataWithMemory({
        removeFiles: () => Promise.reject(new Error('Synthetic failure.')),
      }),
    ).resolves.toEqual({ files: 'unsettled' });
    expect((await present(database)).unfinished).toBe(1);

    // Trying again from the same screen settles it.
    const files = clearedFiles();
    await expect(
      removeAllLocalDataWithMemory({ removeFiles: files.remove }),
    ).resolves.toEqual({ files: 'removed' });
    expect(files.present.size).toBe(0);
  }));

test('an unsettled all marker keeps background backups out until durable narrowing', () =>
  withSeededLocalData(async ({ database }) => {
    const backgroundBackup = jest.fn(async () => 'synthetic snapshot');
    await expect(
      removeAllLocalDataWithMemory({
        removeFiles: async () => {
          throw new Error('Synthetic relocation failure.');
        },
      }),
    ).resolves.toEqual({ files: 'unsettled' });
    expect((await readUnfinishedClear(database))?.files).toBe('all');
    expect(isClearingLocalData()).toBe(true);
    await expect(
      duringLocalActivity('backup', backgroundBackup),
    ).rejects.toThrow('All data is being deleted.');
    expect(backgroundBackup).not.toHaveBeenCalled();
    const ownedReceipt =
      'quarantine-v1:support/00000000-0000-4000-8000-000000000001.leaf';
    await expect(
      finishLocalDataClear(database, async () => [ownedReceipt]),
    ).resolves.toBe(true);
    expect((await readUnfinishedClear(database))?.files).toEqual([
      ownedReceipt,
    ]);
    expect(isClearingLocalData()).toBe(false);
    await expect(duringLocalActivity('backup', backgroundBackup)).resolves.toBe(
      'synthetic snapshot',
    );
    expect(backgroundBackup).toHaveBeenCalledTimes(1);
    await expect(finishLocalDataClear(database, async () => [])).resolves.toBe(
      false,
    );
  }));

test('an authoritative database without a clear marker releases an old process barrier', () =>
  withSeededLocalData(async ({ database }) => {
    notePendingAllFiles(true);
    expect(isClearingLocalData()).toBe(true);
    await resumeLocalDataClear(database);
    expect(isClearingLocalData()).toBe(false);
  }));
