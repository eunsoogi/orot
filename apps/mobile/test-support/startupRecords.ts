import {
  newMealFromPhotos,
  type HealthObservation,
  type ObservationValue,
} from '@orot/domain';
import {
  createRecordRepository,
  insertMeal,
  type SqlDatabase,
} from '@orot/storage';
import {
  food,
  hash,
  photo,
} from '../../../packages/storage/__tests__/mealStorageSupport';

// The fixture and fake first-frame clock share one local afternoon. At 16:00
// an inherited +09:00 offset would put a UTC runner's meal on the next day.
export function startupMealClock() {
  const now = new Date();
  now.setHours(16, 0, 0, 0);
  return now;
}

export function startupMealFixture(now: Date) {
  const capturedAt = now.toISOString();
  const photos = [
    photo('meal', 0, hash('1'), {
      capturedAt,
      utcOffsetMinutes: -now.getTimezoneOffset(),
    }),
  ];
  const meal = {
    ...newMealFromPhotos('meal', photos, capturedAt),
    menuItems: [food()],
  };
  return { meal, photos };
}

export const eatToday = (
  database: SqlDatabase,
  fixture: ReturnType<typeof startupMealFixture>,
) => insertMeal(database, fixture.meal, fixture.photos);

const everyRecord = [
  'encounters',
  'health_observations',
  'manual_history_entries',
  'medication_assertions',
  'medication_definitions',
  'dose_events',
  'symptom_entries',
  'appointments',
  'meal_entries',
  'evidence_spans',
  'source_records',
  'visit_briefs',
];
export async function forgetAll(database: SqlDatabase) {
  for (const table of everyRecord)
    await database.execute(`DELETE FROM ${table}`);
}

const quantity = (amount: number, unit: string): ObservationValue => ({
  kind: 'quantity',
  amount,
  unit,
});

/** Synthetic records of the last days, so each metric draws its own chart. */
export async function recordEveryMetric(database: SqlDatabase, now: Date) {
  const records = createRecordRepository(database);
  const at = (day: number, hour: number) => {
    const date = new Date(now);
    date.setDate(date.getDate() - day);
    date.setHours(hour, 0, 0, 0);
    return date.toISOString();
  };
  const put = (
    concept: string,
    day: number,
    [start, end]: readonly [number, number],
    value: ObservationValue,
    pair = false,
  ) => {
    const id = `startup-${concept}-${day}`;
    const record: HealthObservation = {
      id,
      concept,
      effectiveAt: at(day, start),
      endedAt: at(day, end),
      recordedAt: at(day, end),
      ingestedAt: at(day, end),
      observationKind: concept === 'sleep' ? 'other' : 'measurement',
      value,
      provenance: {
        origin: 'imported',
        sourceRecordIds: pair ? [`startup-pair-${day}`, id] : [id],
        source: {
          system: 'healthkit',
          sourceName: 'synthetic',
          sourceIdentifier: 'synthetic',
        },
      },
      reviewState: { status: 'unreviewed' },
    };
    return records.put('health_observation', record);
  };
  for (const day of [1, 2, 3, 5]) {
    await put('sleep', day, [0, 7], { kind: 'text', text: 'asleepCore' });
    await put('heart_rate', day, [8, 8], quantity(60 + day, 'count/min'));
    await put('body_mass', day, [8, 8], quantity(61 + day / 10, 'kg'));
    await put('step_count', day, [9, 10], quantity(4000 + day * 100, 'count'));
    await put('workout_duration', day, [18, 19], quantity(30 + day, 'min'));
    for (const [part, amount] of [
      ['systolic', 118],
      ['diastolic', 76],
    ] as const)
      await put(
        `blood pressure ${part}`,
        day,
        [8, 8],
        quantity(amount + day, 'mmHg'),
        true,
      );
  }
}
