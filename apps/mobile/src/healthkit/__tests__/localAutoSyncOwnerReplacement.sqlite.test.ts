import { waitFor } from '@testing-library/react-native';
import { createRecordRepository, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  openLocalStorage,
  isCurrentLocalRecordRepository,
} from '../../storage/secureDatabase';
import { healthKit } from '..';
import { syncLocalPreviouslyRequestedHealthKit } from '../autoSyncLocal';
import {
  loadHealthKitAutoSyncStatus,
  saveHealthKitAutoSyncSelection,
} from '../autoSyncCheckpoint';
import { healthKitSampleChangesCheckpointKey } from '../sampleChangesCheckpoint';
import { getHealthKitSyncProgress } from '../syncProgress';
import { observedAt, page } from '../commonObservations/testSupport/sync';
import { deferred } from '../unifiedImport/testSupport';
import type { HealthKitSampleChangesResult } from '../types';

jest.mock('../autoSyncIncrementalLocal', () =>
  (
    require('../../../test-support/loadLocalEntryPoint') as typeof import('../../../test-support/loadLocalEntryPoint')
  ).loadLocalEntryPoint('src/healthkit/autoSyncIncrementalLocal'),
);
jest.mock('../../storage/secureDatabase', () => ({
  openLocalStorage: jest.fn(),
  isCurrentLocalRecordRepository: jest.fn(),
}));
jest.mock('..', () => ({ healthKit: { querySampleChanges: jest.fn() } }));

test.each(['automatic', 'manual'] as const)(
  'a replacement %s sync runs its selected HealthKit query while the retired sync is held',
  async mode => {
    const retired = openSqliteTestDatabase(':memory:');
    const replacement = openSqliteTestDatabase(':memory:');
    const hold = deferred<HealthKitSampleChangesResult>();
    const entered = deferred<void>();
    let pending: Promise<unknown> | undefined;
    let duplicate: Promise<unknown> | undefined;
    let next: Promise<unknown> | undefined;
    try {
      await runMigrations(retired.database);
      await runMigrations(replacement.database);
      const oldOwner = createRecordRepository(retired.database);
      const owner = createRecordRepository(replacement.database);
      let current = oldOwner;
      jest.mocked(openLocalStorage).mockImplementation(async () => current);
      jest
        .mocked(isCurrentLocalRecordRepository)
        .mockImplementation(candidate => candidate === current);
      await saveHealthKitAutoSyncSelection(
        oldOwner,
        ['heartRate'],
        () => observedAt,
      );
      await saveHealthKitAutoSyncSelection(owner, ['steps'], () => observedAt);
      const query = jest.mocked(healthKit.querySampleChanges);
      query.mockClear();
      query.mockImplementation(async ({ feature }) => {
        if (feature === 'heartRate') {
          entered.resolve();
          return await hold.promise;
        }
        return page({ cursor: 'replacement-cursor' });
      });
      pending = syncLocalPreviouslyRequestedHealthKit(mode);
      await entered.promise;
      duplicate = syncLocalPreviouslyRequestedHealthKit(mode);
      await Promise.resolve();
      current = owner;
      next = syncLocalPreviouslyRequestedHealthKit(mode);
      await waitFor(
        () =>
          expect(query).toHaveBeenCalledWith(
            expect.objectContaining({ feature: 'steps', cursor: null }),
          ),
        { timeout: 600 },
      );
      expect(await next).toEqual({
        status: 'complete',
        attemptedFeatures: ['steps'],
      });
      expect(
        (
          await owner.getSyncCheckpoint(
            healthKitSampleChangesCheckpointKey('steps', 'steps'),
          )
        )?.value,
      ).toBe('replacement-cursor');
      expect(await loadHealthKitAutoSyncStatus(owner)).toMatchObject({
        status: 'complete',
      });
      expect(query.mock.calls.map(([x]) => x.feature)).toEqual([
        'heartRate',
        'steps',
      ]);
      hold.resolve({
        status: 'notRun',
        availability: 'unavailable',
        readAuthorization: 'notObservable',
      });
      await Promise.allSettled([pending, duplicate]);
      expect(getHealthKitSyncProgress()).toMatchObject({
        settledStatus: 'complete',
        features: [{ feature: 'steps', state: 'noChange' }],
      });
      expect(await loadHealthKitAutoSyncStatus(owner)).toMatchObject({
        status: 'complete',
      });
    } finally {
      hold.resolve({
        status: 'notRun',
        availability: 'unavailable',
        readAuthorization: 'notObservable',
      });
      await Promise.allSettled([pending, duplicate, next]);
      retired.close();
      replacement.close();
    }
  },
);
