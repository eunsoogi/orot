import { deferred } from '../../calendar/testSupport/calendarAutoSyncFixtures';
import { runHealthKitAutoSync } from '../autoSync';
import {
  healthKitAutoSyncCheckpointKey,
  healthKitAutoSyncStatusCheckpointKey,
} from '../autoSyncCheckpoint';
import { MemoryObservationRepository } from '../commonObservations/testSupport';
import {
  healthKit,
  observedAt,
  page,
} from '../commonObservations/testSupport/sync';
import {
  currentHealthKitSyncResultProgress,
  getHealthKitSyncProgress,
  subscribeHealthKitSyncProgress,
} from '../syncProgress';

test.each(['same', 'foreign', 'retired'] as const)(
  'a late failure cannot replace a settled newer run or retired owner: %s',
  async owner => {
    const repository = new MemoryObservationRepository();
    const newerRepository =
      owner === 'same' ? repository : new MemoryObservationRepository();
    for (const target of new Set([repository, newerRepository]))
      await target.transaction(writer =>
        writer.putSyncCheckpoint({
          key: healthKitAutoSyncCheckpointKey('heartRate'),
          value: 'requested',
          updatedAt: observedAt,
        }),
      );
    const held = deferred<undefined>();
    const entered = deferred<undefined>();
    const transaction = repository.transaction.bind(repository);
    let statusWrites = 0;
    const refused = new Error('Synthetic older checkpoint failed');
    jest.spyOn(repository, 'transaction').mockImplementation(async work => {
      try {
        return await transaction(writer =>
          work({
            ...writer,
            async putSyncCheckpoint(checkpoint) {
              if (
                checkpoint.key === healthKitAutoSyncStatusCheckpointKey &&
                ++statusWrites === 1
              )
                throw refused;
              await writer.putSyncCheckpoint(checkpoint);
            },
          }),
        );
      } catch (error) {
        if (error === refused) {
          // A native failure can arrive after the transaction released the queue.
          entered.resolve(undefined);
          await held.promise;
        }
        throw error;
      }
    });
    const terminals: string[] = [];
    const cancel = subscribeHealthKitSyncProgress((_progress, event) => {
      if (event.type === 'runSettled') terminals.push(event.status);
    });
    try {
      let ownerCurrent = true;
      const options = {
        repository,
        healthKit: {
          ...healthKit([]),
          querySampleChanges: jest.fn(async () =>
            page({ cursor: 'synthetic-cursor' }),
          ),
        },
        now: () => observedAt,
        progressOwnerCurrent: () => ownerCurrent,
      };
      const first = runHealthKitAutoSync(options);
      await entered.promise;
      if (owner === 'retired') {
        ownerCurrent = false;
        expect(getHealthKitSyncProgress()).toMatchObject({
          phase: 'idle',
          features: [],
        });
      } else {
        await expect(
          runHealthKitAutoSync({ ...options, repository: newerRepository }),
        ).resolves.toMatchObject({ status: 'complete' });
        expect(terminals).toEqual(['complete']);
      }
      held.resolve(undefined);
      const stale = await first;
      expect(stale.status).toBe('retryable');
      expect(currentHealthKitSyncResultProgress(stale)).toBe(false);
      expect(terminals).toEqual(owner === 'retired' ? [] : ['complete']);
    } finally {
      held.resolve(undefined);
      cancel();
      jest.restoreAllMocks();
    }
  },
);
