import type { HealthObservation, ObservationValue } from '@orot/domain';
import {
  createRecordRepository,
  insertMeal,
  type SqlDatabase,
} from '@orot/storage';
import {
  food,
  hash,
  mealWith,
  photo,
} from '../../../packages/storage/__tests__/mealStorageSupport';

export const photos = [photo('meal', 0, hash('1'))];
export function meal() {
  const now = new Date();
  // The startup widget reads the device day; the shared photo has a fixed offset.
  return {
    ...mealWith('meal', photos),
    occurredAt: now.toISOString(),
    utcOffsetMinutes: -now.getTimezoneOffset(),
    menuItems: [food()],
  };
}
export const eatToday = (database: SqlDatabase) =>
  insertMeal(database, meal(), photos);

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
export async function recordEveryMetric(database: SqlDatabase) {
  const records = createRecordRepository(database);
  const at = (day: number, hour: number) => {
    const date = new Date();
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
