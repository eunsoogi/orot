import { createRecordRepository, runMigrations } from '@orot/storage';
import type { RecordRepository } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  runHealthKitAutoSync,
  runPreviouslyRequestedHealthKit,
} from '../autoSync';
import { configureHealthKitAutoSync } from '../autoSyncSettings';
import {
  saveHealthKitAutoSyncSelection,
  type HealthKitAutoSyncFeature,
} from '../autoSyncCheckpoint';
import { healthKitSampleChangesCheckpointKey } from '../sampleChangesCheckpoint';
import { DOSE_EVENT_CHECKPOINT_KEY } from '../medications/syncTypes';
import { medication } from '../medications/testSupport';
import { observedAt, page } from '../commonObservations/testSupport/sync';
import { deferred } from '../unifiedImport/testSupport';
import type {
  HealthKitNativeModule,
  HealthKitSampleChangesResult,
} from '../types';

type Query = HealthKitNativeModule['querySampleChanges'];
type Request = Parameters<Query>[0];

/** Holds the first read of `held` so a test can join the in-flight run. */
function nativeReads(held: HealthKitAutoSyncFeature) {
  const gate = deferred<HealthKitSampleChangesResult>();
  const reached = deferred<void>();
  let holding = true;
  const querySampleChanges = jest.fn(async (request: Request) => {
    if (request.feature === held && holding) {
      holding = false;
      reached.resolve();
      return gate.promise;
    }
    return page({ cursor: `${request.feature}-next` });
  });
  return { querySampleChanges, gate, reached };
}

const reads = (query: jest.Mock) =>
  query.mock.calls.map(([request]: [Request]) => [
    request.feature,
    request.cursor,
  ]);

async function withRepository(
  selection: readonly HealthKitAutoSyncFeature[],
  test: (repository: RecordRepository) => Promise<void>,
) {
  const f = openSqliteTestDatabase(':memory:');
  try {
    await runMigrations(f.database);
    const repository = createRecordRepository(f.database);
    await saveHealthKitAutoSyncSelection(
      repository,
      selection,
      () => observedAt,
    );
    await repository.transaction(async writer => {
      for (const feature of ['heartRate', 'steps', 'workouts'] as const) {
        await writer.putSyncCheckpoint({
          key: healthKitSampleChangesCheckpointKey(feature, feature),
          value: `${feature}-anchor`,
          updatedAt: observedAt,
        });
      }
      await writer.putSyncCheckpoint({
        key: DOSE_EVENT_CHECKPOINT_KEY,
        value: 'dose-anchor',
        updatedAt: observedAt,
      });
    });
    await test(repository);
  } finally {
    f.close();
  }
}

const settle = () => new Promise<void>(resolve => setImmediate(resolve));

test('a manual request joins a pending automatic run instead of a second full traversal', async () => {
  await withRepository(['heartRate', 'workouts'], async repository => {
    const native = nativeReads('heartRate');
    const options = {
      repository,
      healthKit: { querySampleChanges: native.querySampleChanges },
      now: () => observedAt,
    };
    const automatic = runPreviouslyRequestedHealthKit(options, 'automatic');
    await native.reached.promise;
    let manualSettled = false;
    const manual = runPreviouslyRequestedHealthKit(options, 'manual').then(
      result => {
        manualSettled = true;
        return result;
      },
    );
    await settle();
    expect(manualSettled).toBe(false);
    native.gate.resolve(page({ cursor: 'heartRate-next' }));
    const [auto, joined] = await Promise.all([automatic, manual]);
    expect(joined).toEqual(auto);
    expect(joined.attemptedFeatures).toEqual(['heartRate', 'workouts']);
    // The joined manual request upgrades the not-yet-read workout pass to a replay.
    expect(reads(native.querySampleChanges)).toEqual([
      ['heartRate', 'heartRate-anchor'],
      ['workouts', null],
    ]);
  });
});

test('a manual request that joins after workouts were read replays only workouts afterwards', async () => {
  await withRepository(['heartRate', 'workouts', 'sleep'], async repository => {
    const native = nativeReads('sleep');
    const options = {
      repository,
      healthKit: { querySampleChanges: native.querySampleChanges },
      now: () => observedAt,
    };
    const automatic = runPreviouslyRequestedHealthKit(options, 'automatic');
    await native.reached.promise;
    const manual = runPreviouslyRequestedHealthKit(options, 'manual');
    await settle();
    native.gate.resolve(page({ cursor: 'sleep-next' }));
    await Promise.all([automatic, manual]);
    expect(reads(native.querySampleChanges)).toEqual([
      ['heartRate', 'heartRate-anchor'],
      ['workouts', 'workouts-anchor'],
      ['sleep', null],
      ['workouts', null],
    ]);
  });
});

test('one manual request reads each requested category once plus the workout replay pages', async () => {
  await withRepository(['heartRate', 'steps', 'workouts'], async repository => {
    const querySampleChanges = jest.fn(async (request: Request) =>
      page({ cursor: `${request.feature}-next` }),
    );
    await runPreviouslyRequestedHealthKit(
      { repository, healthKit: { querySampleChanges }, now: () => observedAt },
      'manual',
    );
    // N incremental categories issue one read each; the replay restarts workouts once.
    expect(reads(querySampleChanges)).toEqual([
      ['heartRate', 'heartRate-anchor'],
      ['steps', 'steps-anchor'],
      ['workouts', null],
    ]);
  });
});

test('a manual request and a Settings save waiting on one run keep both the workout replay and dose history refresh', async () => {
  await withRepository(['workouts', 'medications'], async repository => {
    const native = nativeReads('workouts');
    const healthKit = {
      querySampleChanges: native.querySampleChanges,
      queryMedicationDefinitions: jest.fn(async () => ({
        availability: 'available' as const,
        status: 'completed' as const,
        readAuthorization: 'notObservable' as const,
        completeSnapshot: true,
        medications: [medication('concept-1', 'Synthetic medication')],
      })),
      requestReadAuthorizations: jest.fn(async () => ({
        availability: 'available' as const,
        requestStatus: 'completed' as const,
        readAuthorization: 'notObservable' as const,
        // Only medications were reviewed; the workout replay comes from manual.
        requestedFeatures: ['medications'] as const,
        unsupportedFeatures: [],
      })),
    };
    const options = { repository, healthKit, now: () => observedAt };
    const automatic = runPreviouslyRequestedHealthKit(options, 'automatic');
    await native.reached.promise;
    const manual = runPreviouslyRequestedHealthKit(options, 'manual');
    const saved = configureHealthKitAutoSync(
      ['workouts', 'medications'],
      options,
    );
    await settle();
    native.gate.resolve(page({ cursor: 'workouts-next' }));
    await Promise.all([automatic, manual, saved]);
    const calls = native.querySampleChanges.mock.calls.map(([r]) => r);
    expect(calls.some(r => r.feature === 'workouts' && r.cursor === null)).toBe(
      true,
    );
    expect(
      calls.some(r => r.feature === 'medications' && r.resetAnchor === true),
    ).toBe(true);
  });
});

test('a dose history refresh that joins a workouts-only follow-up pass is kept for medications', async () => {
  await withRepository(['workouts', 'medications'], async repository => {
    const replay = deferred<HealthKitSampleChangesResult>();
    const replayReached = deferred<void>();
    const native = nativeReads('medications');
    const querySampleChanges = jest.fn(async (request: Request) => {
      if (request.feature !== 'workouts' || request.cursor !== null) {
        return native.querySampleChanges(request);
      }
      replayReached.resolve();
      return replay.promise;
    });
    const healthKit = {
      querySampleChanges,
      queryMedicationDefinitions: jest.fn(async () => ({
        availability: 'available' as const,
        status: 'completed' as const,
        readAuthorization: 'notObservable' as const,
        completeSnapshot: true,
        medications: [medication('concept-1', 'Synthetic medication')],
      })),
    };
    const options = { repository, healthKit, now: () => observedAt };
    const automatic = runPreviouslyRequestedHealthKit(options, 'automatic');
    await native.reached.promise;
    // Workouts were already read, so the manual replay becomes a workouts-only pass.
    const manual = runPreviouslyRequestedHealthKit(options, 'manual');
    native.gate.resolve(page({ cursor: 'medications-next' }));
    await replayReached.promise;
    const refresh = runHealthKitAutoSync({
      ...options,
      refreshMedicationDoseHistory: true,
    });
    replay.resolve(page({ cursor: 'workouts-next' }));
    await Promise.all([automatic, manual, refresh]);
    const calls = querySampleChanges.mock.calls.map(([request]) => request);
    expect(
      calls.some(r => r.feature === 'medications' && r.resetAnchor === true),
    ).toBe(true);
  });
});
