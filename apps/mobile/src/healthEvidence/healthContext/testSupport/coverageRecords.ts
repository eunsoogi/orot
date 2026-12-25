import type { HealthObservation } from '@orot/domain';
import { createRecordRepository, type SqlDatabase } from '@orot/storage';

export type CoverageSize = 'short' | 'dense';
const dayMs = 86_400_000;
const seoulOffset = 9 * 3_600_000;
/** 23 December 2026, 08:58 in Seoul. In UTC it is still the 22nd. */
export const coverageNow = '2026-12-22T23:58:00.000Z';
const today = Date.parse('2026-12-22T15:00:00.000Z');

/** The period that the app resolves for these records: first record to now. */
export const coverageWindow = (size: CoverageSize) => ({
  fromInclusive:
    size === 'short' ? '2026-12-10T14:06:00.000Z' : '2026-10-27T14:28:00.000Z',
  toExclusive: coverageNow,
  timeZone: 'Asia/Seoul',
  dataAvailableThrough: coverageNow,
});

const at = (daysAgo: number, minutes: number) =>
  new Date(today - daysAgo * dayMs + minutes * 60_000).toISOString();
const spread = (day: number, size: number) => (day * 13) % size;
const base = (id: string, effectiveAt: string) => ({
  id: `synthetic-coverage-${id}`,
  effectiveAt,
  recordedAt: effectiveAt,
  ingestedAt: coverageNow,
  reviewState: { status: 'unreviewed' as const },
});
const observation = (
  id: string,
  concept: string,
  value: HealthObservation['value'],
  start: string,
  minutes = 0,
): HealthObservation => ({
  ...base(id, start),
  provenance: {
    origin: 'imported',
    sourceRecordIds: [],
    source: { system: 'healthkit', sourceIdentifier: 'synthetic.watch' },
  },
  ...(minutes && {
    endedAt: new Date(Date.parse(start) + minutes * 60_000).toISOString(),
  }),
  observationKind: value?.kind === 'text' ? 'other' : 'measurement',
  concept,
  value,
});
const quantity = (
  id: string,
  concept: string,
  unit: string,
  amount: number,
  start: string,
  minutes?: number,
) =>
  observation(id, concept, { kind: 'quantity', unit, amount }, start, minutes);

function nights(first: number, last: number, parts: number) {
  const stages = ['asleepCore', 'asleepDeep', 'asleepREM'];
  return Array.from({ length: last - first + 1 }, (_, index) => {
    const day = first + index;
    const length = (400 + spread(day, 80)) / parts;
    return Array.from({ length: parts }, (_part, part) =>
      observation(
        `sleep-${day}-${part}`,
        'HKCategoryTypeIdentifierSleepAnalysis',
        { kind: 'text', text: stages[part % 3]! },
        at(day, -60 + spread(day, 50) + part * length),
        length,
      ),
    );
  }).flat();
}
const steps = (first: number, last: number) =>
  Array.from({ length: last - first + 1 }, (_, index) => {
    const day = first + index;
    const amount = 3000 + spread(day, 56) * 120;
    return quantity(
      `steps-${day}`,
      'step_count',
      'count',
      amount,
      at(day, 540),
      30,
    );
  });

function denseObservations() {
  return Array.from({ length: 57 }, (_, day) => {
    const value = spread(day, 56);
    return [
      quantity(`mass-${day}`, 'body_mass', 'kg', 62 + value / 20, at(day, 420)),
      ...[420, 780, 1260].flatMap((minutes, slot) => [
        quantity(
          `heart-${day}-${slot}`,
          'heart_rate',
          'count/min',
          62 + ((value + slot * 9) % 30),
          at(day, minutes),
        ),
        ...(['systolic', 'diastolic'] as const).map((kind, side) =>
          quantity(
            `${kind}-${day}-${slot}`,
            `blood pressure ${kind}`,
            'mmHg',
            112 - side * 42 + ((value + slot * 5) % 24),
            at(day, minutes + 5),
          ),
        ),
      ]),
      ...(day % 2
        ? [
            quantity(
              `workout-${day}`,
              'workout_duration',
              'min',
              20 + (value % 30),
              at(day, 1080),
              20 + (value % 30),
            ),
          ]
        : []),
    ];
  }).flat();
}

/** Made-up records with the days of the investigated short and dense sets. */
export function coverageRecords(size: CoverageSize) {
  const observations = [
    ...nights(0, 12, 1),
    ...steps(1, 12),
    quantity('heart-now', 'heart_rate', 'count/min', 78, at(0, 498)),
    ...(size === 'dense'
      ? [...nights(13, 56, 6), ...steps(13, 56), ...denseObservations()]
      : []),
  ].filter(row => row.effectiveAt < coverageNow);
  const notes = ['두통', '어지러움', '피로감', '목 통증'];
  const symptoms = [
    { start: at(0, 498), description: '합성 기록: 오전부터 가벼운 두통' },
    ...Array.from({ length: size === 'dense' ? 16 : 0 }, (_, index) => ({
      start: at(1 + index * 3, 900),
      description: `합성 기록: ${notes[index % 4]}, 활동 뒤 심해짐`,
    })),
  ].map(({ start, description }, index) => ({
    ...base(`symptom-${index}`, start),
    provenance: { origin: 'user_reported' as const, sourceRecordIds: [] },
    description,
    severity: 3,
    status: 'active' as const,
  }));
  return { observations, symptoms };
}

const seoulDate = (instant: string) =>
  new Date(Date.parse(instant) + seoulOffset).toISOString().slice(0, 10);

/** The local days that hold a stored record of each kind. Computed from the
 * records alone, without any date code of the app. */
export function storedDays(size: CoverageSize) {
  const { observations, symptoms } = coverageRecords(size);
  const days = new Map<string, Set<string>>();
  const add = (kind: string, instant: string) =>
    days.set(kind, (days.get(kind) ?? new Set()).add(seoulDate(instant)));
  for (const row of observations) {
    const kind = row.value?.kind === 'text' ? 'sleep' : row.concept;
    add(kind, row.effectiveAt);
    // A night is recorded on both calendar days that it touches.
    if (kind === 'sleep') add(kind, row.endedAt!);
  }
  for (const row of symptoms) add('symptoms', row.effectiveAt);
  return days;
}

export const seedCoverageRecords = (
  database: SqlDatabase,
  size: CoverageSize,
) => putCoverageRecords(createRecordRepository(database), size);

export async function putCoverageRecords(
  records: ReturnType<typeof createRecordRepository>,
  size: CoverageSize,
) {
  const { observations, symptoms } = coverageRecords(size);
  await records.transaction(async writer => {
    for (const row of observations) await writer.put('health_observation', row);
    for (const row of symptoms) await writer.put('symptom_entry', row);
  });
}
