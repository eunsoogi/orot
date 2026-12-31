import { syncCommonObservationChanges } from '../../healthkit/commonObservations/sync';
import { healthKitSample } from '../../healthkit/commonObservations/testSupport';
import { page } from '../../healthkit/commonObservations/testSupport/sync';
import type { HealthKitNativeModule } from '../../healthkit/types';
import type { ScreenReadStore } from './screenReadsDuringHealthKitCommit';

let workoutOffset = 0;
function workoutPage(count: number) {
  const offset = workoutOffset;
  workoutOffset += count;
  return Array.from({ length: count }, (_, index) => {
    const seq = offset + index;
    const startMs = Date.UTC(2025, 0) + seq * 3_600_000;
    return healthKitSample('workouts', {
      id: '00000000-0000-4000-8000-' + seq.toString(16).padStart(12, '0'),
      startDate: new Date(startMs).toISOString(),
      endDate: new Date(startMs + 30 * 60_000).toISOString(),
      value: 30,
    });
  });
}

/** Commits one page of new HealthKit workouts through the production sync. */
export function commitWorkoutPage(store: ScreenReadStore, count = 200) {
  const samples = workoutPage(count);
  return syncCommonObservationChanges({
    feature: 'workouts',
    repository: store.repository,
    healthKit: {
      querySampleChanges: (async () =>
        page({
          addedSamples: samples,
          cursor: `page-${workoutOffset}`,
          hasMore: false,
        })) as HealthKitNativeModule['querySampleChanges'],
    },
    permissionPreviouslyRequested: true,
    now: () => new Date(Date.UTC(2026, 11, 2) + workoutOffset).toISOString(),
  });
}
