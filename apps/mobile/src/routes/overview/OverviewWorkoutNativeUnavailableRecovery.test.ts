import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/ownedMemoryDatabase';
import { readOverviewHeartWorkout } from './readOverviewHeartWorkout';
import { one, setup, two } from './testSupport/overviewWorkoutCardHarness';

test.each(['same', 'lock', 'changed cohort'] as const)(
  'an untyped transport rejection does not grant retry on foreground (%s)',
  async situation => {
    const lane = await setup();
    const abort = new AbortController();
    const parent = () => true;
    try {
      lane.queryWorkoutPeriodHeartRate.mockRejectedValueOnce(
        new Error('Synthetic bridge failure'),
      );
      const result = await readOverviewHeartWorkout(abort, parent, new Date());
      expect(result.result.status).toBe('unavailable');
      expect(result.retryWorkout).toBeUndefined();
      expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
      lane.transition('background');
      if (situation === 'lock') lane.revoke();
      if (situation === 'changed cohort')
        await lane.repository.delete('health_observation', lane.first.id);
      lane.transition('active');
      expect(result.retryWorkout).toBeUndefined();
      expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
      expect(lane.requestReadAuthorizations).not.toHaveBeenCalled();
    } finally {
      abort.abort();
      lane.close();
    }
  },
);

test('a native lock report before the first read does not block it or need a recovery receipt', async () => {
  const lane = await setup();
  try {
    lane.revoke();
    const result = await readOverviewHeartWorkout(
      new AbortController(),
      () => true,
      new Date(),
    );
    expect(result.result.status).toBe('available');
    expect(result.retryWorkout).toBeUndefined();
    expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
  } finally {
    lane.close();
  }
});

test('reads the stored workouts of seven local days and gives the reading up at local midnight', async () => {
  const lane = await setup();
  const abort = new AbortController();
  const now = new Date();
  try {
    const read = await readOverviewHeartWorkout(abort, () => true, now);
    expect(read.result.status).toBe('available');
    const request = lane.queryWorkoutPeriodHeartRate.mock.calls[0]![0];
    const from = new Date(now);
    from.setHours(0, 0, 0, 0);
    from.setDate(from.getDate() - 6);
    expect(request.fromInclusive).toBe(from.toISOString());
    expect(request.toExclusive).toBe(now.toISOString());
    expect(request.workouts.map(workout => workout.id)).toEqual([
      one.toLowerCase(),
      two.toLowerCase(),
    ]);
    expect(read.snapshotCurrent?.()).toBe(true);
    const midnight = new Date(now);
    midnight.setHours(24, 0, 0, 0);
    const clock = jest.spyOn(Date, 'now');
    try {
      clock.mockReturnValue(midnight.getTime() - 1);
      expect(read.snapshotCurrent?.()).toBe(true);
      clock.mockReturnValue(midnight.getTime());
      expect(read.snapshotCurrent?.()).toBe(false);
    } finally {
      clock.mockRestore();
    }
  } finally {
    abort.abort();
    lane.close();
  }
});
