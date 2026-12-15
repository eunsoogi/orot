import { installNativeModule } from '../../../test-support/installNativeModule';
import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import { createRecordRepository } from '@orot/storage';
import { open, type DB } from '@op-engineering/op-sqlite';
import { AppState } from 'react-native';
import { createSecureOverviewReader } from '../secureOverviewReader';
import { healthKitSample } from '../../healthkit/commonObservations/testSupport';
import { runPreviouslyRequestedHealthKit } from '../../healthkit/autoSync';
import { healthKitAutoSyncCheckpointKey } from '../../healthkit/autoSyncCheckpoint';
import { readIndependentOverviewSnapshot } from '../../routes/overview/independentOverviewSnapshot';
import { openOpSqliteFileQueue } from '../../../test-support/opSqliteFileQueueFixture';
import {
  acquireIndependentReadEpoch,
  awaitIndependentReadSettlementResult,
  guardedNativeDatabase,
} from '../protectedReadEpoch';
import { readCommittedRecentSourcePage } from '../committedRecentSourcePage';
import { createSymptomSummaryStorage } from '../symptomSummaryStorage';
import { bindProtectedLocalRepositories } from '../workoutStepAnchorContract';
import { readonlyOpen } from '../../routes/overview/testSupport/overviewReadOnlySnapshotFixture';
jest.mock('@op-engineering/op-sqlite', () => ({
  IOS_LIBRARY_PATH: 'synthetic-only',
  isSQLCipher: () => true,
  open: jest.fn(),
}));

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
] as const)(
  'stock cold HealthKit nonempty Steps page overlapping actual separate Overview reader: %s',
  async mode => {
    const f = openOpSqliteFileQueue();
    const nativeRejections: unknown[] = [];
    const completedRollbacks: string[] = [];
    let submittedGenericWrites = 0;
    const owner = guardedNativeDatabase(
      f.database,
      undefined,
      async (work, observe) => {
        // Delivery is simulated; the rollback receipt depends on actual
        // completed SQLite ROLLBACK on this fixture's serialized owner.
        const before = completedRollbacks.length;
        try {
          await f.database.transaction(work);
          observe('committed');
        } catch (error) {
          nativeRejections.push(error);
          if (completedRollbacks.length === before + 1) observe('rolled_back');
          throw error;
        }
      },
    );
    f.observeControl(query => {
      if (query === 'ROLLBACK;') completedRollbacks.push(query);
    });
    f.observeSubmit(query => {
      if (/^INSERT INTO .*health_observations/i.test(query))
        submittedGenericWrites++;
    });
    let reading: Promise<unknown> | undefined;
    let epoch: ReturnType<typeof acquireIndependentReadEpoch>;
    const readerHeld = gate();
    const releaseReader = gate();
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
        await tx.put('source_record', {
          id: 'synthetic-import',
          sourceKind: 'medical_document',
          ingestedAt: when,
          title: 'Synthetic file',
          provenance: { origin: 'imported', sourceRecordIds: [] },
          reviewState: { status: 'unreviewed' },
        });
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
      if (mode !== 'no concurrent reader') {
        epoch = acquireIndependentReadEpoch(owner);
        expect(epoch).toBeDefined();
        reading = readIndependentOverviewSnapshot(
          () => readonlyOpen(f.filename, () => {}),
          () => epoch?.current() === true,
          async () => true,
          async tx => {
            await tx.execute('SELECT count(*) FROM healthkit_sync_checkpoints');
            readerHeld.release();
            await releaseReader.wait;
            return true;
          },
          jest.fn(),
        );
        await Promise.race([
          readerHeld.wait,
          reading.then(() => {
            throw new Error('reader did not hold actual SQL');
          }),
        ]);
      }
      const querySampleChanges = jest.fn(async () => ({
        availability: 'available' as const,
        status: 'completed' as const,
        readAuthorization: 'notObservable' as const,
        addedSamples: [
          healthKitSample('steps', {
            id: 'only-synthetic-step',
            startDate: when,
            endDate: when,
          }),
        ],
        deletedSampleIds: [],
        cursor: 'synthetic-nonempty-advance',
        hasMore: false,
      }));
      const result = await runPreviouslyRequestedHealthKit(
        {
          repository: repo,
          healthKit: { querySampleChanges },
          now: () => when,
        },
        'automatic',
      );
      expect(querySampleChanges).toHaveBeenCalledTimes(1);
      expect(result.attemptedFeatures).toEqual(['steps']);
      const controls = f.events.slice(afterSetup).map(entry => entry.event);
      expect(controls).toContain('COMMIT;');
      const checkpoint = await repo.getSyncCheckpoint('healthkit:steps:steps');
      if (mode === 'default rollback journal') {
        expect(controls).toContain('ROLLBACK;');
        expect(completedRollbacks).toHaveLength(nativeRejections.length);
        expect(nativeRejections.length).toBeGreaterThan(0);
        for (const error of nativeRejections)
          expect(error).toEqual(
            expect.objectContaining({
              message: expect.stringContaining('database is locked'),
            }),
          );
        expect(checkpoint).toBeNull();
        expect(await repo.list('health_observation')).toEqual([]);
        expect(result.status).toBe('retryable');
        expect(await awaitIndependentReadSettlementResult(owner, 1000)).toBe(
          'settled',
        );
        expect(submittedGenericWrites).toBe(1);
        releaseReader.release();
        await reading;
        expect(epoch?.current()).toBe(false);
        const fresh = acquireIndependentReadEpoch(owner);
        expect(fresh?.current()).toBe(true);
        fresh?.dispose();
        const signal = new AbortController().signal;
        const initialPhase = AppState.currentState;

        const confirm = jest.fn(async () => true);
        AppState.currentState = 'active';
        const restoreExecution = installNativeModule(
          'ConversationExecutionModule',
          {
            protectedDataAvailable: confirm,
            addListener: jest.fn(),
            removeListeners: jest.fn(),
          },
        );
        try {
          const chart = createSecureOverviewReader(
            async () => {},
            () => owner as unknown as DB,
            async () => 'synthetic-only',
            'synthetic.sqlite',
          );
          const publish = jest.fn();
          jest.mocked(open).mockImplementation(() => {
            const handle = readonlyOpen(f.filename, () => {});
            return {
              ...handle,
              async closeOwnedPhysical() {
                handle.close();
              },
            } as unknown as DB;
          });
          await expect(chart(new Date(when), signal, publish)).resolves.toBe(
            'published',
          );
          expect(confirm).not.toHaveBeenCalled();
          expect(open).toHaveBeenCalledTimes(1);
          expect(publish).toHaveBeenCalledTimes(1);
          const records = await readCommittedRecentSourcePage(
            owner,
            undefined,
            signal,
            async () => true,
          );
          expect(records.map(row => row.id)).toEqual(['synthetic-import']);
        } finally {
          AppState.currentState = initialPhase;
          restoreExecution();
        }
      } else {
        expect(controls).not.toContain('ROLLBACK;');
        expect(nativeRejections).toEqual([]);
        expect(checkpoint?.value).toBe('synthetic-nonempty-advance');
        expect(await repo.list('health_observation')).toHaveLength(1);
        expect(result.status).toBe('complete');
        expect(await awaitIndependentReadSettlementResult(owner, 1000)).toBe(
          'settled',
        );
      }
    } finally {
      releaseReader.release();
      await reading;
      epoch?.dispose();
      await f.close();
    }
  },
);
