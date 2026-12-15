import { createRecordRepository, runMigrations } from '@orot/storage';
import type { RecordRepository } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { runPreviouslyRequestedHealthKit } from '../autoSync';
import { configureHealthKitAutoSync } from '../autoSyncSettings';
import {
  saveHealthKitAutoSyncSelection,
  type HealthKitAutoSyncFeature,
} from '../autoSyncCheckpoint';
import { healthKitSampleChangesCheckpointKey } from '../sampleChangesCheckpoint';
import { manualWorkoutHistoryReplayWindowMs } from '../workoutHistoryReplayWindow';
import { observedAt, page } from '../commonObservations/testSyncSupport';
import { deferred } from '../unifiedImport/testSupport';
import type {
  HealthKitNativeModule,
  HealthKitSampleChangesResult,
} from '../types';

type Request = Parameters<HealthKitNativeModule['querySampleChanges']>[0];

/** A settable clock so a test can move past the manual replay window. */
function clock(start = observedAt) {
  let at = Date.parse(start);
  return {
    now: () => new Date(at).toISOString(),
    advance: (ms: number) => {
      at += ms;
    },
  };
}

/** Workout reads that restart from the beginning of the history. */
const workoutReplays = (query: jest.Mock) =>
  query.mock.calls.filter(
    ([request]: [Request]) =>
      request.feature === 'workouts' && request.cursor === null,
  ).length;

const workoutReads = (query: jest.Mock) =>
  query.mock.calls.filter(
    ([request]: [Request]) => request.feature === 'workouts',
  ).length;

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
      for (const feature of ['heartRate', 'workouts'] as const) {
        await writer.putSyncCheckpoint({
          key: healthKitSampleChangesCheckpointKey(feature, feature),
          value: `${feature}-anchor`,
          updatedAt: observedAt,
        });
      }
    });
    await test(repository);
  } finally {
    f.close();
  }
}

const reviewedWorkouts = jest.fn(async () => ({
  availability: 'available' as const,
  requestStatus: 'completed' as const,
  readAuthorization: 'notObservable' as const,
  requestedFeatures: ['workouts'] as const,
  unsupportedFeatures: [],
}));

test('a completed permission re-check replays workouts once and later manual taps in the window stay incremental', async () => {
  await withRepository(['workouts'], async repository => {
    const time = clock();
    const querySampleChanges = jest.fn(async (request: Request) =>
      page({ cursor: `${request.feature}-next` }),
    );
    const options = {
      repository,
      healthKit: {
        querySampleChanges,
        requestReadAuthorizations: reviewedWorkouts,
      },
      now: time.now,
    };

    await configureHealthKitAutoSync(['workouts'], options);
    expect(workoutReplays(querySampleChanges)).toBe(1);

    time.advance(60 * 1000);
    await runPreviouslyRequestedHealthKit(options, 'manual');
    await runPreviouslyRequestedHealthKit(options, 'manual');
    expect(workoutReplays(querySampleChanges)).toBe(1);
    expect(workoutReads(querySampleChanges)).toBe(3);

    // Another completed permission re-check still recovers missed workouts.
    await configureHealthKitAutoSync(['workouts'], options);
    expect(workoutReplays(querySampleChanges)).toBe(2);
  });
});

test('a repeated manual tap within the window reads only the incremental workout anchor', async () => {
  await withRepository(['heartRate', 'workouts'], async repository => {
    const time = clock();
    const querySampleChanges = jest.fn(async (request: Request) =>
      page({ cursor: `${request.feature}-next` }),
    );
    const options = {
      repository,
      healthKit: { querySampleChanges },
      now: time.now,
    };

    await runPreviouslyRequestedHealthKit(options, 'manual');
    expect(workoutReplays(querySampleChanges)).toBe(1);

    time.advance(manualWorkoutHistoryReplayWindowMs - 1);
    await runPreviouslyRequestedHealthKit(options, 'manual');
    expect(workoutReplays(querySampleChanges)).toBe(1);
    expect(querySampleChanges.mock.calls.at(-1)?.[0]).toMatchObject({
      feature: 'workouts',
      cursor: 'workouts-next',
    });
  });
});

test('a manual tap after the window has elapsed replays the workout history again', async () => {
  await withRepository(['workouts'], async repository => {
    const time = clock();
    const querySampleChanges = jest.fn(async (request: Request) =>
      page({ cursor: `${request.feature}-next` }),
    );
    const options = {
      repository,
      healthKit: { querySampleChanges },
      now: time.now,
    };

    await runPreviouslyRequestedHealthKit(options, 'manual');
    time.advance(manualWorkoutHistoryReplayWindowMs);
    await runPreviouslyRequestedHealthKit(options, 'manual');
    expect(workoutReplays(querySampleChanges)).toBe(2);
  });
});

test('a retryable replay does not start the window', async () => {
  await withRepository(['workouts'], async repository => {
    const time = clock();
    let fail = true;
    const querySampleChanges = jest.fn(async (request: Request) => {
      if (fail) {
        fail = false;
        throw new Error('Synthetic HealthKit read failure.');
      }
      return page({ cursor: `${request.feature}-next` });
    });
    const options = {
      repository,
      healthKit: { querySampleChanges },
      now: time.now,
    };

    expect(
      (await runPreviouslyRequestedHealthKit(options, 'manual')).status,
    ).toBe('retryable');
    await runPreviouslyRequestedHealthKit(options, 'manual');
    expect(workoutReplays(querySampleChanges)).toBe(2);
  });
});

test('a manual tap that joins after workouts were read adds no workout read within the window', async () => {
  await withRepository(['workouts', 'sleep'], async repository => {
    const time = clock();
    const gate = deferred<HealthKitSampleChangesResult>();
    const reached = deferred<void>();
    let holdSleep = false;
    const querySampleChanges = jest.fn(async (request: Request) => {
      if (request.feature === 'sleep' && holdSleep) {
        holdSleep = false;
        reached.resolve();
        return gate.promise;
      }
      return page({ cursor: `${request.feature}-next` });
    });
    const options = {
      repository,
      healthKit: { querySampleChanges },
      now: time.now,
    };
    await runPreviouslyRequestedHealthKit(options, 'manual');
    expect(workoutReplays(querySampleChanges)).toBe(1);
    const before = workoutReads(querySampleChanges);

    holdSleep = true;
    const automatic = runPreviouslyRequestedHealthKit(options, 'automatic');
    await reached.promise;
    const manual = runPreviouslyRequestedHealthKit(options, 'manual');
    await new Promise<void>(resolve => setImmediate(resolve));
    gate.resolve(page({ cursor: 'sleep-next' }));
    await Promise.all([automatic, manual]);
    // Only the automatic incremental workout read; no replay follow-up pass.
    expect(workoutReads(querySampleChanges)).toBe(before + 1);
    expect(workoutReplays(querySampleChanges)).toBe(1);
  });
});

test('a manual tap that joins a run already replaying workouts is not replayed again', async () => {
  await withRepository(['workouts'], async repository => {
    const time = clock();
    const gate = deferred<HealthKitSampleChangesResult>();
    const reached = deferred<void>();
    let holding = true;
    const querySampleChanges = jest.fn(async (request: Request) => {
      if (request.feature === 'workouts' && holding) {
        holding = false;
        reached.resolve();
        return gate.promise;
      }
      return page({ cursor: `${request.feature}-next` });
    });
    const options = {
      repository,
      healthKit: { querySampleChanges },
      now: time.now,
    };
    const first = runPreviouslyRequestedHealthKit(options, 'manual');
    await reached.promise;
    const second = runPreviouslyRequestedHealthKit(options, 'manual');
    gate.resolve(page({ cursor: 'workouts-next' }));
    await Promise.all([first, second]);
    expect(workoutReads(querySampleChanges)).toBe(1);
    expect(workoutReplays(querySampleChanges)).toBe(1);
  });
});
