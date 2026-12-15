import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import {
  createRecordRepository,
  type SqlDatabase,
  type SqlValue,
} from '@orot/storage';
import { runPreviouslyRequestedHealthKit } from '../../healthkit/autoSync';
import { healthKitAutoSyncCheckpointKey } from '../../healthkit/autoSyncCheckpoint';
import { readIndependentOverviewSnapshot } from '../../routes/overview/independentOverviewSnapshot';
import { openOpSqliteFileQueue } from '../../../test-support/opSqliteFileQueueFixture';
import {
  acquireIndependentReadEpoch,
  awaitIndependentReadSettlementResult,
  guardedNativeDatabase,
  hasPendingWorkoutMetadata,
} from '../protectedReadEpoch';
import { readCommittedRecentSourcePage } from '../committedRecentSourcePage';
import { createSymptomSummaryStorage } from '../symptomSummaryStorage';
import { bindProtectedLocalRepositories } from '../workoutStepAnchorContract';

const { DatabaseSync } = require('node:sqlite');
const when = '2035-01-01T00:00:00.000Z';
const gate = () => {
  let release!: () => void;
  const wait = new Promise<void>(resolve => {
    release = resolve;
  });
  return { wait, release };
};

test.each([
  'default rollback journal',
  'WAL control',
  'no concurrent reader',
  'held post-read OS proof',
  'reader close unproved',
] as const)(
  'stock cold HealthKit empty cursor overlapping actual separate Overview reader: %s',
  async mode => {
    const f = openOpSqliteFileQueue();
    let transactions = 0;
    const nativeRejections: unknown[] = [];
    const completedRollbacks: string[] = [];
    const owner = guardedNativeDatabase({
      ...f.database,
      async transaction(operation) {
        transactions++;
        try {
          await f.database.transaction(operation);
        } catch (error) {
          nativeRejections.push(error);
          throw error;
        }
      },
    });
    f.observeControl(query => {
      if (query === 'ROLLBACK;') completedRollbacks.push(query);
    });
    let reading: Promise<unknown> | undefined;
    let epoch: ReturnType<typeof acquireIndependentReadEpoch>;
    const readerHeld = gate();
    const releaseReader = gate();
    const proofHeld = gate();
    const releaseProof = gate();
    let readDone = false;
    try {
      await prepareBorrowedDatabase(owner);
      await createSymptomSummaryStorage(owner).list();
      if (mode === 'WAL control')
        await owner.execute('PRAGMA journal_mode = WAL');
      expect((await owner.execute('PRAGMA journal_mode')).rows).toEqual([
        { journal_mode: mode === 'WAL control' ? 'wal' : 'delete' },
      ]);
      const repo = bindProtectedLocalRepositories(
        createRecordRepository(owner),
        owner,
        () => true,
      );
      await repo.transaction(async tx => {
        await tx.putSyncCheckpoint({
          key: healthKitAutoSyncCheckpointKey('steps'),
          value: 'requested',
          updatedAt: when,
        });
      });
      expect(await awaitIndependentReadSettlementResult(owner, 1000)).toBe(
        'settled',
      );
      const afterSetup = f.events.length;
      const transactionsAfterSetup = transactions;
      if (mode !== 'no concurrent reader') {
        epoch = acquireIndependentReadEpoch(owner);
        expect(epoch).toBeDefined();
        const finish = epoch?.beginPhysicalReader();
        expect(finish).toBeDefined();
        reading = readIndependentOverviewSnapshot(
          () => {
            const handle = new DatabaseSync(f.filename, { readOnly: true });
            const execute: SqlDatabase['execute'] = async (
              sql: string,
              bindings?: SqlValue[],
            ) => {
              const statement = handle.prepare(sql);
              if (statement.columns().length)
                return { rows: statement.all(...(bindings ?? [])) };
              statement.run(...(bindings ?? []));
              return { rows: [] };
            };
            return {
              execute,
              async transaction(operation) {
                handle.exec('BEGIN');
                try {
                  await operation({
                    execute,
                    commit: () => {
                      handle.exec('COMMIT');
                      return { rows: [] };
                    },
                    rollback: () => {
                      handle.exec('ROLLBACK');
                      return { rows: [] };
                    },
                  });
                  handle.exec('COMMIT');
                } catch (error) {
                  handle.exec('ROLLBACK');
                  throw error;
                }
              },
              close() {
                handle.close();
                if (mode === 'reader close unproved')
                  throw Error('close unproved');
              },
            };
          },
          () => epoch?.current() === true,
          async () => {
            proofHeld.release();
            if (mode === 'held post-read OS proof') await releaseProof.wait;
            return true;
          },
          async tx => {
            await tx.execute('SELECT count(*) FROM healthkit_sync_checkpoints');
            readerHeld.release();
            await releaseReader.wait;
            return true;
          },
          jest.fn(),
          finish,
        ).finally(() => {
          readDone = true;
        });
        await Promise.race([
          readerHeld.wait,
          reading.then(() => {
            throw new Error('reader did not hold actual SQL');
          }),
        ]);
      }
      if (mode === 'held post-read OS proof') {
        releaseReader.release();
        await proofHeld.wait;
      }
      const querySampleChanges = jest.fn(async () => ({
        availability: 'available' as const,
        status: 'completed' as const,
        readAuthorization: 'notObservable' as const,
        addedSamples: [],
        deletedSampleIds: [],
        cursor: 'synthetic-empty-advance',
        hasMore: false,
      }));
      const sync = runPreviouslyRequestedHealthKit(
        {
          repository: repo,
          healthKit: { querySampleChanges },
          now: () => when,
        },
        'automatic',
      );
      if (
        mode !== 'no concurrent reader' &&
        mode !== 'held post-read OS proof'
      ) {
        for (let i = 0; i < 30 && !hasPendingWorkoutMetadata(owner); i++)
          await new Promise<void>(resolve => setImmediate(resolve));
        expect(hasPendingWorkoutMetadata(owner)).toBe(true);
        expect(acquireIndependentReadEpoch(owner)).toBeUndefined();
        expect(transactions).toBe(transactionsAfterSetup);
        releaseReader.release();
      }
      const result = await sync;
      expect(querySampleChanges).toHaveBeenCalledTimes(1);
      expect(result.attemptedFeatures).toEqual(['steps']);
      if (mode === 'held post-read OS proof') expect(readDone).toBe(false);
      if (mode === 'reader close unproved') {
        expect(result.status).toBe('retryable');
        expect(transactions).toBe(transactionsAfterSetup);
        expect(
          await repo.getSyncCheckpoint('healthkit:steps:steps'),
        ).toBeNull();
        expect(await awaitIndependentReadSettlementResult(owner, 1000)).toBe(
          'settlement_failed',
        );
        return;
      }
      const controls = f.events.slice(afterSetup).map(entry => entry.event);
      expect(controls).toContain('COMMIT;');
      const checkpoint = await repo.getSyncCheckpoint('healthkit:steps:steps');
      expect(nativeRejections).toEqual([]);
      expect(completedRollbacks).toEqual([]);
      await expect(readCommittedRecentSourcePage(owner)).resolves.toEqual([]);
      expect(checkpoint?.value).toBe('synthetic-empty-advance');
      expect(result.status).toBe('complete');
      expect(await awaitIndependentReadSettlementResult(owner, 1000)).toBe(
        'settled',
      );
    } finally {
      releaseReader.release();
      releaseProof.release();
      await reading;
      epoch?.dispose();
      await f.close();
    }
  },
);
