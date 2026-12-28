import { HealthObservationSchema, type HealthObservation } from '@orot/domain';

/** The end of the period of these records: 09:00 in Seoul. */
export const timedWindow = {
  fromInclusive: '2026-12-08T15:00:00.000Z',
  toExclusive: '2026-12-23T00:00:00.000Z',
  timeZone: 'Asia/Seoul',
};

/** Workouts of a whole number of minutes, of a part of one and of more than an
 * hour, as a person reads them. */
export const workoutLengths = [
  { minutes: 21, shown: '21분' },
  { minutes: 45.5, shown: '46분' },
  { minutes: 95.25, shown: '1시간 35분' },
  { minutes: 120.75, shown: '2시간 1분' },
] as const;

const observation = (
  id: string,
  start: string,
  minutes: number,
  fields: object,
): HealthObservation =>
  HealthObservationSchema.parse({
    id,
    effectiveAt: start,
    endedAt: new Date(Date.parse(start) + minutes * 60_000).toISOString(),
    recordedAt: start,
    ingestedAt: timedWindow.toExclusive,
    provenance: {
      origin: 'imported',
      sourceRecordIds: [],
      source: { system: 'healthkit', sourceIdentifier: 'synthetic.watch' },
    },
    reviewState: { status: 'unreviewed' },
    observationKind: 'measurement',
    ...fields,
  });

/** One made-up workout, stored in minutes or in seconds. */
export const workout = (
  id: string,
  start: string,
  minutes: number,
  unit: 'min' | 's' = 'min',
) =>
  observation(id, start, minutes, {
    concept: 'workout_duration',
    value: {
      kind: 'quantity',
      amount: unit === 's' ? minutes * 60 : minutes,
      unit,
    },
  });

/** A workout and a night on each of eight days, every length changed by the
 * same share. The counts and the days do not depend on it. */
export function timedRecords(unit: 'min' | 's', share = 1) {
  const lengths = [...workoutLengths, ...workoutLengths];
  return lengths.flatMap(({ minutes }, index) => {
    const day = String(index + 10);
    const asleep = (420.5 + index * 7) * share;
    return [
      workout(
        `workout-${index}`,
        `2026-12-${day}T21:19:00.000Z`,
        minutes * share,
        unit,
      ),
      observation(`night-${index}`, `2026-12-${day}T13:00:00.000Z`, asleep, {
        observationKind: 'other',
        concept: 'HKCategoryTypeIdentifierSleepAnalysis',
        value: { kind: 'text', text: 'asleepCore' },
      }),
    ];
  });
}
