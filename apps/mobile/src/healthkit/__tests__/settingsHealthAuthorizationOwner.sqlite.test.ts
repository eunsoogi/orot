import { createRecordRepository, runMigrations } from '@orot/storage';
import { createHealthEvidenceTestDatabase } from '../../healthEvidence/localEvidenceTestSupport';
import { deferred } from '../../calendar/testSupport/calendarAutoSyncFixtures';
import {
  isCurrentLocalRecordRepository,
  openLocalStorage,
} from '../../storage/secureDatabase';
import {
  healthKit,
  observedAt,
  page,
} from '../commonObservations/testSyncSupport';
import {
  healthKitAutoSyncCheckpointKey,
  loadHealthKitAutoSyncStatus,
} from '../autoSyncCheckpoint';
import { requestAndSyncLocalHealthKit } from '../autoSyncLocal';
import { currentHealthKitSyncResultProgress } from '../syncProgress';

jest.mock('../../storage/secureDatabase', () => ({
  openLocalStorage: jest.fn(),
  isCurrentLocalRecordRepository: jest.fn(),
}));
jest.mock('../autoSyncLocal', () =>
  (
    require('../../../test-support/loadLocalEntryPoint') as typeof import('../../../test-support/loadLocalEntryPoint')
  ).loadLocalEntryPoint('src/healthkit/autoSyncLocal'),
);
jest.mock('..', () => ({
  healthKit: {
    requestReadAuthorizations: jest.fn(),
    querySampleChanges: jest.fn(),
  },
}));

test.each(['repository', 'route'] as const)(
  'a new Settings %s must not borrow a retired pending authorization',
  async replacement => {
    const sessions = [
      createHealthEvidenceTestDatabase(),
      createHealthEvidenceTestDatabase(),
    ];
    const [old, fresh] = await Promise.all(
      sessions.map(async entry => {
        await runMigrations(entry.database);
        return createRecordRepository(entry.database);
      }),
    );
    const replacementRepository = replacement === 'route' ? old! : fresh!;
    let current = old!;
    let oldRoute = true;
    const replacementOpened = deferred<undefined>();
    jest.mocked(openLocalStorage).mockImplementation(async () => {
      if (!oldRoute && current === replacementRepository)
        replacementOpened.resolve(undefined);
      return current;
    });
    jest
      .mocked(isCurrentLocalRecordRepository)
      .mockImplementation(candidate => candidate === current);
    const native = (require('..') as typeof import('..')).healthKit;
    const firstPrompt =
      deferred<Awaited<ReturnType<typeof native.requestReadAuthorizations>>>();
    const entered = deferred<undefined>();
    jest
      .mocked(native.requestReadAuthorizations)
      .mockImplementationOnce(() => {
        entered.resolve(undefined);
        return firstPrompt.promise;
      })
      .mockResolvedValueOnce({
        availability: 'available',
        requestStatus: 'completed',
        readAuthorization: 'notObservable',
        requestedFeatures: ['steps'],
        unsupportedFeatures: [],
      });
    jest
      .mocked(native.querySampleChanges)
      .mockResolvedValue(page({ cursor: 'fresh-steps' }));
    try {
      for (const [store, feature] of [
        [old!, 'heartRate'],
        [fresh!, 'steps'],
      ] as const)
        await store.transaction(writer =>
          writer.putSyncCheckpoint({
            key: healthKitAutoSyncCheckpointKey(feature),
            value: 'requested',
            updatedAt: observedAt,
          }),
        );
      const request = (canStart: () => boolean) =>
        requestAndSyncLocalHealthKit({
          canStart,
          onAuthorizationSettled: jest.fn(),
        });
      const retiredOutcome = request(() => oldRoute);
      expect(
        await Promise.race([
          entered.promise.then(() => true),
          retiredOutcome.then(() => false),
        ]),
      ).toBe(true);
      oldRoute = false;
      current = replacementRepository;
      if (replacement === 'route')
        await current.transaction(async writer => {
          await writer.putSyncCheckpoint({
            key: healthKitAutoSyncCheckpointKey('heartRate'),
            value: 'disabled',
            updatedAt: observedAt,
          });
          await writer.putSyncCheckpoint({
            key: healthKitAutoSyncCheckpointKey('steps'),
            value: 'requested',
            updatedAt: observedAt,
          });
        });
      const freshOutcome = request(() => true);
      await replacementOpened.promise;
      expect(native.requestReadAuthorizations).toHaveBeenCalledTimes(1);
      firstPrompt.resolve({
        availability: 'unavailable',
        requestStatus: 'notRequested',
        readAuthorization: 'notObservable',
        requestedFeatures: [],
        unsupportedFeatures: [],
      });
      const [retired, completed] = await Promise.all([
        retiredOutcome,
        freshOutcome,
      ]);
      expect(retired.status).toBe('retryable');
      expect(currentHealthKitSyncResultProgress(retired)).toBe(false);
      expect(completed).toMatchObject({
        status: 'complete',
        attemptedFeatures: ['steps'],
      });
      expect(currentHealthKitSyncResultProgress(completed)).toBe(true);
      expect(native.requestReadAuthorizations).toHaveBeenCalledTimes(2);
      expect(native.querySampleChanges).toHaveBeenCalledTimes(1);
      if (replacement === 'repository')
        expect(await loadHealthKitAutoSyncStatus(old!)).toBeNull();
      expect(
        await loadHealthKitAutoSyncStatus(replacementRepository),
      ).toMatchObject({
        status: 'complete',
      });
    } finally {
      for (const session of sessions) session.close();
      jest.resetAllMocks();
    }
  },
);
