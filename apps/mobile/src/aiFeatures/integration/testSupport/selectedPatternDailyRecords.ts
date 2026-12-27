import type { createRecordRepository, SqlDatabase } from '@orot/storage';
import type { HealthPatternMetric } from '../../../healthEvidence/healthContext/healthPatternCatalog';
import { reportObservation } from './dailyReportFailureStageFixtures';
import { seedPatternMeal, seedPatternNight } from './selectedPatternMeals';
import {
  importedPatternProvenance,
  patternStepWriter,
} from './selectedPatternObservations';

const firstDay = Date.parse('2035-01-01T00:00:00+09:00');
const dayMs = 86_400_000;
export const dailyPatternDays = 56;

/** An instant of the synthetic calendar. Seoul keeps one offset all year, so
 * a day here is always 24 hours and `day` 0 is the first of the 8 weeks. */
export const dailyPatternInstant = (day: number, minutes: number) =>
  new Date(firstDay + day * dayMs + minutes * 60_000).toISOString();

/** The last `weeks` of the seeded period, as complete local days. */
export const dailyPatternWindow = (weeks: number) => ({
  fromInclusive: dailyPatternInstant(dailyPatternDays - weeks * 7, 0),
  toExclusive: dailyPatternInstant(dailyPatternDays, 0),
  timeZone: 'Asia/Seoul',
});

export type DailyPatternDensity = Readonly<{
  sleepSegments?: number;
  stepPackets?: number;
  /** Alternating days hold this many workouts and one more. */
  workoutSessions?: number;
}>;

/** A person who recorded everything on each of 56 days. Each measure takes a
 * different value every day, so a median split leaves out at most the one
 * middle day of an odd count. */
export async function seedDailyPatternRecords(
  database: SqlDatabase,
  repository: ReturnType<typeof createRecordRepository>,
  {
    sleepSegments = 3,
    stepPackets = 2,
    workoutSessions = 1,
  }: DailyPatternDensity = {},
) {
  const step = patternStepWriter(repository, (day, time) =>
    dailyPatternInstant(day, Number(time)),
  );
  const measure = (
    day: number,
    id: string,
    concept: string,
    unit: string,
    amount: number,
  ) => {
    const at = dailyPatternInstant(day, 720);
    return repository.put('health_observation', {
      ...reportObservation,
      id: `${id}-${day}`,
      concept,
      effectiveAt: at,
      recordedAt: at,
      ingestedAt: at,
      value: { kind: 'quantity', unit, amount },
      provenance: importedPatternProvenance('synthetic.meter', `${id}-${day}`),
    });
  };
  const workout = async (day: number, index: number, minutes: number) => {
    const start = 17 * 60 + distinct(day) + index * 75;
    const id = `workout-${day}-${index}`;
    const from = dailyPatternInstant(day, start);
    const through = dailyPatternInstant(day, start + minutes);
    await repository.put('health_observation', {
      ...reportObservation,
      id,
      concept: 'workout_duration',
      effectiveAt: from,
      recordedAt: from,
      endedAt: through,
      ingestedAt: through,
      value: { kind: 'quantity', unit: 'min', amount: minutes - 1 },
      workout: { activityName: 'running', activityType: 37 },
      provenance: importedPatternProvenance('synthetic.watch', id),
    });
  };
  const stages = Array.from(
    { length: sleepSegments },
    (_, index) => ['3', '4', '5'][index % 3]!,
  );
  for (let day = 0; day < dailyPatternDays; day++) {
    const value = distinct(day);
    await measure(day, 'weight', 'body_mass', 'kg', 60 + value / 10);
    await measure(
      day,
      'systolic',
      'blood pressure systolic',
      'mmHg',
      100 + value,
    );
    await measure(
      day,
      'diastolic',
      'blood pressure diastolic',
      'mmHg',
      60 + value,
    );
    for (let packet = 0; packet < stepPackets; packet++) {
      const start = 8 * 60 + packet;
      await step(
        day,
        `steps-${day}-${packet}`,
        packet ? 10 : 1000 + value * 100,
        String(start),
        String(start + 1),
      );
    }
    const sessions = workoutSessions + (day % 2);
    for (let index = 0; index < sessions; index++)
      await workout(day, index, index ? 10 : 10 + value / 4);
    for (const [name, start] of [
      ['first', 7 * 60],
      ['last', 18 * 60],
    ] as const)
      await seedPatternMeal(
        database,
        `meal-${name}-${day}`,
        dailyPatternInstant(day, start + value),
        540,
      );
    await seedPatternNight(
      repository,
      `night-${day}`,
      dailyPatternInstant(day, 22 * 60 + value),
      dailyPatternInstant(day + 1, 6 * 60 + 2 * value),
      stages,
    );
  }
}

/** Visits every value from 0 to 55 once, out of calendar order. */
function distinct(day: number) {
  return (day * 13) % dailyPatternDays;
}

export function recordKind(metric: HealthPatternMetric) {
  if (metric.includes('meal')) return 'meal';
  if (/sleep|bedtime|wake/u.test(metric)) return 'sleep';
  return metric.startsWith('workout') ? 'workout' : metric;
}

/** How many records of each kind and seeded day the opened sources hold. */
export function recordsByDay(opened: readonly (readonly string[])[]) {
  const days = new Map<string, Map<number, number>>();
  for (const id of opened.flat()) {
    const [, kind, day] = /^([a-z-]+?)-(\d+)(?:-\d+)?$/u.exec(id)!;
    const counts = days.get(kind!) ?? new Map<number, number>();
    counts.set(Number(day), (counts.get(Number(day)) ?? 0) + 1);
    days.set(kind!, counts);
  }
  return days;
}
