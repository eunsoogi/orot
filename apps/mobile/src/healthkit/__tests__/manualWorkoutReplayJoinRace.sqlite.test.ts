import type { RecordRepository } from '@orot/storage';
import { runPreviouslyRequestedHealthKit } from '../autoSync';
import { workoutHistoryReplayCheckpointKey } from '../workoutHistoryReplayWindow';
import { observedAt, page } from '../commonObservations/testSupport/sync';
import { deferred } from '../unifiedImport/testSupport';
import {
  withWorkoutReplayRepository,
  workoutReplays,
} from '../testSupport/workoutReplayWindowFixture';
import type { HealthKitNativeModule } from '../types';

type Request = Parameters<HealthKitNativeModule['querySampleChanges']>[0];

/** Answers a chosen replay-marker read with the row it read at call time,
 * but only after `release`, so the answer is stale by then. */
function staleMarkerReads(
  repository: RecordRepository,
  hold: (read: number) => boolean,
) {
  const release = deferred<void>();
  const held = deferred<void>();
  let reads = 0;
  const get = repository.getSyncCheckpoint.bind(repository);
  const wrapped: RecordRepository = {
    ...repository,
    getSyncCheckpoint: async key => {
      const row = await get(key);
      if (key === workoutHistoryReplayCheckpointKey && hold(++reads)) {
        held.resolve();
        await release.promise;
      }
      return row;
    },
  };
  return { wrapped, release, held, get };
}

/** Holds the sleep read of the first automatic run, after workouts were read. */
function sleepHeldReads() {
  const gate = deferred<void>();
  const reached = deferred<void>();
  let holding = true;
  const querySampleChanges = jest.fn(async (request: Request) => {
    if (request.feature === 'sleep' && holding) {
      holding = false;
      reached.resolve();
      await gate.promise;
    }
    return page({ cursor: `${request.feature}-next` });
  });
  return { querySampleChanges, gate, reached };
}

test('two manual taps joining after the workout read replay the history once even when a window answer arrives late', async () => {
  await withWorkoutReplayRepository(['workouts', 'sleep'], async repository => {
    let gateOpen = false;
    // Delays any second marker read made while the run waits at sleep.
    const marker = staleMarkerReads(repository, read => read >= 2 && !gateOpen);
    const native = sleepHeldReads();
    const run = (mode: 'manual' | 'automatic') =>
      runPreviouslyRequestedHealthKit(
        {
          repository: marker.wrapped,
          healthKit: { querySampleChanges: native.querySampleChanges },
          now: () => observedAt,
        },
        mode,
      );
    const automatic = run('automatic');
    await native.reached.promise;
    const first = run('manual');
    const second = run('manual');
    await new Promise<void>(resolve => setImmediate(resolve));
    gateOpen = true;
    native.gate.resolve();
    await Promise.all([automatic, first]);
    expect(await marker.get(workoutHistoryReplayCheckpointKey)).not.toBeNull();
    marker.release.resolve();
    await second;
    expect(workoutReplays(native.querySampleChanges)).toBe(1);
  });
});

test('a manual tap whose window answer arrives after its run settled rechecks the marker before replaying', async () => {
  await withWorkoutReplayRepository(['workouts', 'sleep'], async repository => {
    // Only the late join's own decision is answered late and stale.
    const marker = staleMarkerReads(repository, read => read === 1);
    const native = sleepHeldReads();
    const run = (mode: 'manual' | 'automatic') =>
      runPreviouslyRequestedHealthKit(
        {
          repository: marker.wrapped,
          healthKit: { querySampleChanges: native.querySampleChanges },
          now: () => observedAt,
        },
        mode,
      );
    const automatic = run('automatic');
    await native.reached.promise;
    const late = run('manual');
    await marker.held.promise;
    native.gate.resolve();
    await automatic;
    // A separate tap replays and starts the window while the answer is held.
    await run('manual');
    expect(workoutReplays(native.querySampleChanges)).toBe(1);
    marker.release.resolve();
    await late;
    expect(workoutReplays(native.querySampleChanges)).toBe(1);
  });
});
