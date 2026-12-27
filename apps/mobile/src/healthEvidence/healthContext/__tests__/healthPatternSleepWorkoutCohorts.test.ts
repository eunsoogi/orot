import { localQueryTimestampKey } from '@orot/storage';
import { shiftDate } from '../calendarDate';
import { healthPatternPlanFor } from '../healthPatternCatalog';
import { sleepWorkoutAvailability } from '../healthPatternSleepWorkoutCohorts';

test('gates exact relative-day cohort plans and rejects a workout coincident with sleep onset', () => {
  const nights = Array.from({ length: 6 }, (_, index) => {
    const bedtimeDate = shiftDate('2026-10-02', index);
    return {
      bedtimeDate,
      wakeDate: shiftDate(bedtimeDate, 1),
      onsetKey: localQueryTimestampKey(bedtimeDate + 'T22:00:00.0001Z'),
      bedtime: 500 + index * 10,
      wake: 350 + index * 10,
      asleepSeconds: 20_000 + index * 1000,
      memberCount: 10,
    };
  });
  const workouts = new Map(
    [...nights.map(night => night.bedtimeDate), nights.at(-1)!.wakeDate].map(
      (date, index) =>
        [
          date,
          {
            activeMinutes: 23 + index,
            elapsedMinutes: 30 + index,
            sessions: 1,
            latestEndKey: localQueryTimestampKey(date + 'T22:00:00Z'),
          },
        ] as const,
    ),
  );
  const following = healthPatternPlanFor(
    'asleep-duration',
    'workout-sessions',
    'following_civil_day',
    'lower_vs_upper_observed',
  )!;
  const sameNight = healthPatternPlanFor(
    'workout-active-minutes',
    'asleep-duration',
    'same_night',
    'lower_vs_upper_observed',
  )!;
  expect(sleepWorkoutAvailability(nights, workouts, () => false, 2048)).toEqual(
    [],
  );
  const allow = (plan: { id: string }) =>
    [following.id, sameNight.id].includes(plan.id);
  expect(
    sleepWorkoutAvailability(nights, workouts, allow, 2048).map(
      item => item.planId,
    ),
  ).toEqual([sameNight.id, following.id]);
  expect(
    sleepWorkoutAvailability(nights, workouts, allow, 2048).map(
      item =>
        Object.getOwnPropertyDescriptor(item, 'selectedReferenceCount')?.value,
    ),
  ).toEqual([66, 66]);
  expect(
    sleepWorkoutAvailability(
      nights.map(night => ({ ...night, memberCount: 400 })),
      workouts,
      allow,
      2048,
    ),
  ).toEqual([]);
  const firstDay = nights[0]!.bedtimeDate;
  workouts.set(firstDay, {
    ...workouts.get(firstDay)!,
    latestEndKey: nights[0]!.onsetKey,
  });
  expect(
    sleepWorkoutAvailability(nights, workouts, allow, 2048).map(
      item => item.planId,
    ),
  ).toEqual([following.id]);
});
