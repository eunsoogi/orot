import { createRecordRepository } from '@orot/storage';
import { withMigratedDatabase } from '../../../test-support/withMigratedDatabase';
import { runHealthKitAutoSync } from '../autoSync';
import { healthKitSample } from '../commonObservations/testSupport';
import {
  healthKitAutoSyncCheckpointKey,
  healthKitAutoSyncStatusCheckpointKey,
  loadHealthKitAutoSyncStatus,
} from '../autoSyncCheckpoint';
import {
  healthKit,
  observedAt,
  page,
} from '../commonObservations/testSupport/sync';
import {
  createHealthKitSyncProgressPublisher,
  getHealthKitSyncProgress,
} from '../syncProgress';
import { deferred } from '../../calendar/testSupport/calendarAutoSyncFixtures';

test.each([0, 1, 2])(
  'mixed category results remain distinct from aggregate persistence failure (%s)',
  async failures => {
    await withMigratedDatabase(async ({ database }) => {
      const repository = createRecordRepository(database);
      const old = '2026-10-04T01:29:00.000Z';
      const features = ['heartRate', 'restingHeartRate', 'steps'] as const;
      await repository.transaction(async tx => {
        for (const feature of features)
          await tx.putSyncCheckpoint({
            key: healthKitAutoSyncCheckpointKey(feature),
            value: 'requested',
            updatedAt: old,
          });
        await tx.putSyncCheckpoint({
          key: healthKitAutoSyncStatusCheckpointKey,
          value: 'complete',
          updatedAt: old,
        });
      });
      const transaction = repository.transaction.bind(repository);
      let remainingFailures = failures;
      let aggregateWrites = 0;
      const fault = jest
        .spyOn(repository, 'transaction')
        .mockImplementation(work =>
          transaction(tx =>
            work({
              ...tx,
              async putSyncCheckpoint(checkpoint) {
                if (checkpoint.key === healthKitAutoSyncStatusCheckpointKey) {
                  aggregateWrites++;
                  if (remainingFailures-- > 0)
                    throw Error('Synthetic status write failure');
                }
                return tx.putSyncCheckpoint(checkpoint);
              },
            }),
          ),
        );
      try {
        let denyResting = true;
        const native = healthKit([]);
        jest
          .mocked(native.querySampleChanges)
          .mockImplementation(async ({ feature }) => {
            if (denyResting && feature === 'restingHeartRate')
              throw Error('Synthetic read failure');
            return page({
              cursor: 'synthetic-' + feature,
              ...(denyResting && feature === 'heartRate'
                ? { addedSamples: [healthKitSample('heartRate')] }
                : {}),
            });
          });
        const first = await runHealthKitAutoSync({
          repository,
          healthKit: native,
          now: () => observedAt,
        });
        expect(first.status).toBe('retryable');
        expect(first.attemptedFeatures).toEqual(
          expect.arrayContaining(features),
        );
        expect(getHealthKitSyncProgress().features).toEqual(
          expect.arrayContaining([
            { feature: 'heartRate', state: 'complete' },
            { feature: 'restingHeartRate', state: 'retryable' },
            { feature: 'steps', state: 'noChange' },
          ]),
        );
        expect(await loadHealthKitAutoSyncStatus(repository)).toEqual({
          status: failures === 2 ? 'complete' : 'retryable',
          updatedAt: failures === 2 ? old : observedAt,
        });
        expect(aggregateWrites).toBe(failures ? 2 : 1);
        expect(native.querySampleChanges).toHaveBeenCalledTimes(3);
        denyResting = false;
        await expect(
          runHealthKitAutoSync({
            repository,
            healthKit: native,
            now: () => observedAt,
          }),
        ).resolves.toMatchObject({ status: 'complete' });
        expect(native.requestReadAuthorization).not.toHaveBeenCalled();
        expect(await loadHealthKitAutoSyncStatus(repository)).toEqual({
          status: 'complete',
          updatedAt: observedAt,
        });
      } finally {
        fault.mockRestore();
      }
    });
  },
);

test.each(['replaced', 'locked'] as const)(
  'an admitted first writer does not settle after the run is %s before its acknowledgement',
  async retirement => {
    await withMigratedDatabase(async ({ database }) => {
      const repository = createRecordRepository(database);
      const old = '2026-10-04T01:29:00.000Z';
      const original = repository.transaction.bind(repository);
      await original(async tx => {
        await tx.putSyncCheckpoint({
          key: healthKitAutoSyncStatusCheckpointKey,
          value: 'retryable',
          updatedAt: old,
        });
        await tx.putSyncCheckpoint({
          key: healthKitAutoSyncCheckpointKey('heartRate'),
          value: 'requested',
          updatedAt: old,
        });
      });
      const entered = deferred<undefined>();
      const unblock = deferred<undefined>();
      let owner = true;
      let receiptAttempts = 0;
      const writer = jest
        .spyOn(repository, 'transaction')
        .mockImplementation(work =>
          original(tx =>
            work({
              ...tx,
              async putSyncCheckpoint(checkpoint) {
                if (checkpoint.key === healthKitAutoSyncStatusCheckpointKey) {
                  receiptAttempts++;
                  entered.resolve(undefined);
                  await unblock.promise;
                }
                return tx.putSyncCheckpoint(checkpoint);
              },
            }),
          ),
        );
      try {
        const pending = runHealthKitAutoSync({
          repository,
          healthKit: healthKit([page({ cursor: 'synthetic-cursor' })]),
          now: () => observedAt,
          progressOwnerCurrent: () => owner,
        });
        await entered.promise;
        if (retirement === 'replaced') {
          const replacement = createHealthKitSyncProgressPublisher(() => true);
          replacement({ type: 'runStarted' });
          // The new publisher has not written or acknowledged a receipt yet.
        } else {
          owner = false;
        }
        unblock.resolve(undefined);
        await expect(pending).resolves.toMatchObject({ status: 'skipped' });
        expect(receiptAttempts).toBe(1);
        expect(await loadHealthKitAutoSyncStatus(repository)).toEqual({
          status: 'retryable',
          updatedAt: old,
        });
      } finally {
        unblock.resolve(undefined);
        writer.mockRestore();
      }
    });
  },
);
