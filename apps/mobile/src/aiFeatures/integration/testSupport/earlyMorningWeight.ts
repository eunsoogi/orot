import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import { reportObservation } from './dailyReportFailureStageFixtures';

/** In UTC this moment is still the day before. */
export const earlyMorning = {
  instant: '2026-12-22T21:19:00.000Z',
  shown: '2026년 12월 23일 06:19',
  kilograms: 61.375,
} as const;

type Records = Pick<ReturnType<typeof createRecordRepository>, 'put'>;

/** One made-up weight, stored in UTC as every record is. */
export const putWeightAt = (records: Records, instant: string) =>
  records.put('health_observation', {
    ...reportObservation,
    id: 'synthetic-early-weight',
    effectiveAt: instant,
    recordedAt: instant,
    ingestedAt: instant,
    concept: 'body_mass',
    value: { kind: 'quantity', amount: earlyMorning.kilograms, unit: 'kg' },
  });
export const seedEarlyMorningWeight = (database: SqlDatabase) =>
  putWeightAt(createRecordRepository(database), earlyMorning.instant);

/** What a model that copies its material writes about the time of the weight. */
export function repeatedWeightTime(body: string) {
  const plain = body.replaceAll('\\', '');
  const found = new RegExp(
    `"(?:수치|amount)":${earlyMorning.kilograms},"[^"]+":"([^"]+)"`,
    'u',
  ).exec(plain);
  if (!found) throw new Error('The material has no time for the weight.');
  return `${found[1]}에 잰 체중이 ${earlyMorning.kilograms} kg이에요.`;
}

/** A stored instant, a stored rate unit, or a field name that has a word. */
export function expectAppWords(text: string) {
  expect(text).not.toMatch(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/u);
  expect(text).not.toContain('count/min');
  expect(text).not.toMatch(
    /"(?:occurredAt|effectiveAt|sampleCount|recordedDays|minimumSample|maximumSample|severity|asleepSeconds)\\*":/u,
  );
}
