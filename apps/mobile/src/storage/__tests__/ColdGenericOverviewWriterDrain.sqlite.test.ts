import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import { NativeModules } from 'react-native';
import { createReplyNotificationLedger } from '../../replyNotifications/replyNotificationLedger';
import { readIndependentOverviewSnapshot } from '../../routes/overview/independentOverviewSnapshot';
import { readonlyOpen } from '../../routes/overview/testSupport/overviewReadOnlySnapshotFixture';
import { openOpSqliteFileQueue } from '../../../test-support/opSqliteFileQueueFixture';
import {
  acquireIndependentReadEpoch,
  awaitIndependentReadSettlementResult,
  guardedNativeDatabase,
} from '../protectedReadEpoch';
import { observeSharedDatabase } from '../sharedDatabaseDiagnostics';
import { createSymptomSummaryStorage } from '../symptomSummaryStorage';

function gate() {
  let release!: () => void;
  const wait = new Promise<void>(resolve => {
    release = resolve;
  });
  return { release, wait };
}
test.each([
  ['generic', true],
  ['direct', true],
  ['generic', false],
  ['direct', false],
] as const)(
  'stock %s mutation waits for physical Overview close (proved=%s)',
  async (lane, closed) => {
    const f = openOpSqliteFileQueue();
    const owner = guardedNativeDatabase(f.database);
    const diagnostics = NativeModules.OrotProviderDiagnostics;
    const report = jest.fn();
    NativeModules.OrotProviderDiagnostics = { enabled: true, report };
    const db = observeSharedDatabase(owner);
    const ledger = createReplyNotificationLedger(db);
    const entered = gate();
    const release = gate();
    const controls: string[] = [];
    const admitted = gate();
    let reader: Promise<unknown> | undefined;
    try {
      await prepareBorrowedDatabase(owner);
      await createSymptomSummaryStorage(owner).list();
      // In steady startup the table already exists; the initializer still
      // calls its stock SQL, then the exact recovery callback runs.
      expect(await ledger.retries()).toEqual([]);
      expect(await ledger.claim('synthetic-claim')).toBe(true);
      report.mockClear();
      report.mockImplementation((family, stage, result) => {
        if (
          family === 'storage' &&
          stage === 'sql_other' &&
          result === 'started'
        )
          admitted.release();
      });
      f.observeControl(sql => controls.push(sql));
      const order: string[] = [];
      f.observeSubmit(sql => {
        if (sql.startsWith('UPDATE reply_notification_claims'))
          order.push('dispatch');
      });
      const epoch = acquireIndependentReadEpoch(owner);
      const finish = epoch?.beginPhysicalReader();
      expect(finish).toBeDefined();
      reader = readIndependentOverviewSnapshot(
        () => {
          const handle = readonlyOpen(f.filename, () => order.push('close'));
          return {
            ...handle,
            close() {
              handle.close();
              if (!closed) throw new Error('Synthetic close not acknowledged');
            },
          };
        },
        () => epoch?.current() === true,
        async () => true,
        async tx => {
          await tx.execute('SELECT count(*) FROM healthkit_sync_checkpoints');
          entered.release();
          await release.wait;
          return true;
        },
        jest.fn(),
        finish,
      );
      await Promise.race([
        entered.wait,
        reader.then(outcome => {
          throw new Error(String(outcome));
        }),
      ]);
      const write =
        lane === 'generic'
          ? ledger.recover()
          : ledger.finish('synthetic-claim');
      const outcome = write.then(
        () => 'fulfilled',
        () => 'rejected',
      );
      await Promise.race([
        admitted.wait,
        outcome.then(() => {
          throw new Error('Write settled before closing the held reader.');
        }),
      ]);
      expect(await awaitIndependentReadSettlementResult(owner, 20)).toBe(
        'wait_expired',
      );
      expect(order).toEqual([]);
      release.release();
      expect(await outcome).toBe(closed ? 'fulfilled' : 'rejected');
      await expect(reader).resolves.toBe('discarded');
      expect(order).toEqual(
        closed
          ? lane === 'generic'
            ? ['close', 'dispatch', 'dispatch']
            : ['close', 'dispatch']
          : ['close'],
      );
      expect(controls).toEqual(
        lane === 'direct'
          ? []
          : closed
            ? ['BEGIN TRANSACTION;', 'COMMIT;']
            : ['BEGIN TRANSACTION;', 'ROLLBACK;'],
      );
      expect(
        (
          await db.execute(
            'SELECT state FROM reply_notification_claims WHERE request_id = ?',
            ['synthetic-claim'],
          )
        ).rows,
      ).toEqual([
        { state: closed ? (lane === 'generic' ? 'retry' : 'done') : 'pending' },
      ]);
      expect(await ledger.retries()).toEqual(
        lane === 'generic' && closed ? ['synthetic-claim'] : [],
      );
      expect(await awaitIndependentReadSettlementResult(owner, 1000)).toBe(
        closed ? 'settled' : 'settlement_failed',
      );
      expect(
        report.mock.calls.filter(args => args[0] === 'storage_settlement'),
      ).toEqual(
        closed
          ? []
          : [['storage_settlement', 'reader_close', 'native_unconfirmed']],
      );
    } finally {
      NativeModules.OrotProviderDiagnostics = diagnostics;
      release.release();
      await reader;
      await f.close();
    }
  },
);
