import { readOverviewHeartWorkout } from './readOverviewHeartWorkout';
import { resultFor, setup } from './testSupport/overviewWorkoutCardHarness';

jest.mock('../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));

test.each(['same', 'lock', 'changed cohort'] as const)(
  'only a genuine native failure can recover with the same exact foreground owner; a lock is no gate (%s)',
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
      expect(result.recoverWorkoutOnForeground).toBeDefined();
      expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
      lane.transition('background');
      expect(await result.recoverWorkoutOnForeground?.()).toBeUndefined();
      expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
      if (situation === 'lock') lane.revoke();
      if (situation === 'changed cohort')
        await lane.repository.delete('health_observation', lane.first.id);
      lane.transition('active');
      lane.queryWorkoutPeriodHeartRate.mockImplementationOnce(async query => ({
        ...resultFor(query),
        mean: 123,
      }));
      const recovered = await result.recoverWorkoutOnForeground?.();
      if (situation !== 'changed cohort') {
        expect(recovered?.result).toEqual(
          expect.objectContaining({ status: 'available', mean: 123 }),
        );
        expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(2);
        expect(
          lane.queryWorkoutPeriodHeartRate.mock.calls[1]?.[0].workouts,
        ).toEqual(lane.queryWorkoutPeriodHeartRate.mock.calls[0]?.[0].workouts);
      } else {
        expect(recovered?.result.status).not.toBe('available');
        expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
      }
      expect(await result.recoverWorkoutOnForeground?.()).toBeUndefined();
      expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(
        situation !== 'changed cohort' ? 2 : 1,
      );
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
    expect(result.recoverWorkoutOnForeground).toBeUndefined();
    expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
  } finally {
    lane.close();
  }
});
