import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import { createRecordRepository } from '@orot/storage';
import { openOpSqliteFileQueue } from '../../../test-support/opSqliteFileQueueFixture';
import { completeCanonicalLocalStorageSetup } from '../canonicalLocalStorageSetup';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import { guardedNativeDatabase } from '../protectedReadEpoch';
import * as diagnostics from '../overviewReadDiagnostics';
import { readStartupOverviewSavedSession } from '../startupOverviewSavedSession';

interface FixtureWriter {
  postMessage(command: 'commit'): void;
  terminate(): Promise<number>;
}

const { Worker } = require('node:worker_threads') as {
  Worker: new (
    source: string,
    options: { eval: true; workerData: string },
  ) => FixtureWriter;
};
const { once } = require('node:events') as {
  once(writer: FixtureWriter, event: 'message'): Promise<unknown[]>;
};

const sqliteWriter = `
const { parentPort, workerData } = require('node:worker_threads');
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync(workerData);
db.exec("BEGIN EXCLUSIVE");
db.prepare("UPDATE healthkit_sync_checkpoints SET value = ? WHERE checkpoint_key = ?").run('current', 'synthetic-health-cursor');
parentPort.postMessage('locked');
parentPort.once('message', command => {
  if (command !== 'commit') throw new Error('Unknown fixture command');
  db.exec('COMMIT');
  db.close();
  parentPort.postMessage('committed');
});
`;

/** The fixture can verify the read collides with a real independent lock,
 * without timer scheduling being part of the positive-case acceptance. */
function expectReadLock(filename: string, sql: string) {
  const { DatabaseSync } = require('node:sqlite') as {
    DatabaseSync: new (
      filename: string,
      options: { readOnly: true },
    ) => {
      exec(sql: string): void;
      prepare(sql: string): { all(): unknown };
      close(): void;
    };
  };
  const probe = new DatabaseSync(filename, { readOnly: true });
  try {
    probe.exec('PRAGMA busy_timeout = 0');
    expect(() => probe.prepare(sql).all()).toThrow(
      expect.objectContaining({ errcode: 5 }),
    );
  } finally {
    probe.close();
  }
}

test.each(['short', 'held', 'retired'] as const)(
  'protected startup saved report handles an independent rollback-journal HealthKit commit (%s)',
  async mode => {
    const file = openOpSqliteFileQueue();
    const database = guardedNativeDatabase(file.database);
    const controller = new AbortController();
    const diagnostic = jest.spyOn(diagnostics, 'reportOverviewRead');
    let owner = true;
    let writer: FixtureWriter | undefined;
    let written: Promise<unknown> | undefined;
    try {
      await prepareBorrowedDatabase(database);
      const repo = await completeCanonicalLocalStorageSetup(
        database,
        createRecordRepository(database),
        () => owner,
      );
      await repo.transaction(tx =>
        tx.putSyncCheckpoint({
          key: 'synthetic-health-cursor',
          value: 'previous',
          updatedAt: '2035-01-01T00:00:00.000Z',
        }),
      );
      const archive = createConversationArtifactStorage(database);
      const session = await archive.continuousSession(
        {
          providerId: 'apple-foundation-models',
          modelId: 'apple-foundation-models-system-default',
        },
        'synthetic-saved-report-session',
        '2035-01-01T00:00:00.000Z',
        controller.signal,
      );
      expect((await database.execute('PRAGMA journal_mode')).rows).toEqual([
        { journal_mode: 'delete' },
      ]);
      expect((await database.execute('PRAGMA busy_timeout')).rows).toEqual([
        { timeout: 120 },
      ]);
      writer = new Worker(sqliteWriter, {
        eval: true,
        workerData: file.filename,
      });
      await expect(once(writer, 'message')).resolves.toEqual(['locked']);
      const connection = writer;
      const committed = (written = once(connection, 'message'));
      const reads: string[] = [];
      let probeObserved = false;
      file.delayWorker(async sql => {
        reads.push(sql);
        if (reads.length === 1 && mode !== 'held') {
          // The protected read is already queued. Have SQLite execute the
          // exact pending SELECT on a probe while the independent writer owns
          // the lock, then release the queue only after committed visibility.
          expectReadLock(file.filename, sql);
          probeObserved = true;
          connection.postMessage('commit');
          await committed;
        }
      });
      file.observeWorker(() => {
        if (mode === 'retired') owner = false;
      });
      const read = await readStartupOverviewSavedSession({
        database,
        isCurrentDatabase: candidate => owner && candidate === database,
        signal: controller.signal,
      });
      if (mode === 'short') {
        expect(read).toMatchObject({
          status: 'admitted',
          lease: { id: session.id },
        });
        if (read.status === 'admitted') read.retire();
      } else expect(read).toEqual({ status: 'unavailable' });
      expect(reads.every(sql => sql.trimStart().startsWith('SELECT'))).toBe(
        true,
      );
      expect(probeObserved).toBe(mode !== 'held');
      expect(reads).toHaveLength(mode === 'short' ? 2 : 1);
      if (mode === 'held') {
        expect(diagnostic).toHaveBeenCalledWith('startup_session', {
          error: expect.objectContaining({ errcode: 5 }),
        });
        connection.postMessage('commit');
      }
      await expect(written).resolves.toEqual(['committed']);
      file.delayWorker();
      file.observeWorker();
      expect(
        await repo.getSyncCheckpoint('synthetic-health-cursor'),
      ).toMatchObject({
        value: 'current',
      });
    } finally {
      diagnostic.mockRestore();
      controller.abort();
      if (writer) await writer.terminate();
      written?.catch(() => {});
      await file.close();
    }
  },
);
