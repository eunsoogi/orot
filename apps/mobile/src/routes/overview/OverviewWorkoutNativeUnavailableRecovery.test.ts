import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/ownedMemoryDatabase';
import { readOverviewHeartWorkout } from './readOverviewHeartWorkout';
import { setup } from './testSupport/overviewWorkoutCardHarness';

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
