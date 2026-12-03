import { NativeModules, Platform } from 'react-native';
import { readPopulatedOverviewWorkout } from '../populatedOverviewNativeWorkout';

const workout = {
  id: 'C59FDB7C-7B52-4BE8-994B-D33C6FC6D396',
  start: '2035-01-01T10:00:00.000Z',
  end: '2035-01-01T10:30:00.000Z',
  sourceBundle: 'com.example.synthetic.workout',
};
const settings = {
  OROT_TEST_OVERVIEW_WORKOUT_ID: workout.id,
  OROT_TEST_OVERVIEW_WORKOUT_START: workout.start,
  OROT_TEST_OVERVIEW_WORKOUT_END: workout.end,
  OROT_TEST_OVERVIEW_WORKOUT_SOURCE: workout.sourceBundle,
};
const now = new Date('2035-01-01T12:00:00.000Z');

test('storage-only seed does not require the native workout bridge', async () => {
  await expect(
    readPopulatedOverviewWorkout(undefined, now),
  ).resolves.toBeUndefined();
});

test.each([
  ['exact metadata', {}],
  [
    'different start',
    { OROT_TEST_OVERVIEW_WORKOUT_START: '2035-01-01T10:01:00.000Z' },
  ],
  [
    'different end',
    { OROT_TEST_OVERVIEW_WORKOUT_END: '2035-01-01T10:29:00.000Z' },
  ],
  [
    'different source',
    { OROT_TEST_OVERVIEW_WORKOUT_SOURCE: 'com.example.other' },
  ],
] as const)(
  'workout seed admits only the native-confirmed record: %s',
  async (mode, override) => {
    const previousPlatform = Platform.OS;
    const previousBridge = NativeModules.HealthKitModule;
    const single = jest.fn(async () => ({ status: 'available' }));
    const period = jest.fn(
      async (request: { workouts: readonly (typeof workout)[] }) => {
        const candidate = request.workouts[0];
        const matches =
          candidate?.id === workout.id &&
          candidate.start === workout.start &&
          candidate.end === workout.end &&
          candidate.sourceBundle === workout.sourceBundle;
        if (!matches) return { status: 'unavailable' };
        return {
          status: 'available',
          fromInclusive: workout.start,
          toExclusive: workout.end,
          workoutCohortPolicy: 'exact-visible-native-cohort',
          sampleCount: 1,
          minimum: 120,
          mean: 120,
          maximum: 120,
          firstSampleAtMs: Date.parse(workout.start),
          lastSampleAtMs: Date.parse(workout.start),
          membershipRevision: 'v1:' + '0'.repeat(64),
        };
      },
    );
    Platform.OS = 'ios';
    NativeModules.HealthKitModule = {
      queryWorkoutHeartRate: single,
      queryWorkoutPeriodHeartRate: period,
      cancelWorkoutPeriodHeartRate: jest.fn(),
    };
    try {
      const result = readPopulatedOverviewWorkout(
        { ...settings, ...override },
        now,
      );
      if (mode === 'exact metadata') {
        await expect(result).resolves.toEqual({
          id: workout.id,
          startDate: workout.start,
          endDate: workout.end,
          sourceIdentifier: workout.sourceBundle,
        });
      } else {
        await expect(result).rejects.toThrow('does not match the seed');
      }
      expect(period).toHaveBeenCalledTimes(1);
      expect(period).toHaveBeenCalledWith(
        expect.objectContaining({
          workoutCohortPolicy: 'exact-visible-native-cohort',
          workouts: [expect.objectContaining({ id: workout.id })],
        }),
      );
      expect(single).not.toHaveBeenCalled();
    } finally {
      Platform.OS = previousPlatform;
      NativeModules.HealthKitModule = previousBridge;
    }
  },
);
