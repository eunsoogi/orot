import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import { reportObservation } from './dailyReportFailureStageFixtures';

/** In UTC this moment is still the day before. */
export const earlyMorning = {
  instant: '2026-12-22T21:19:00.000Z',
  shown: '2026년 12월 23일 06:19',
  kilograms: 61.375,
  symptom: '새벽 합성 증상',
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

/** A made-up symptom of the same moment. Every entry of a list has its time. */
export const seedEarlyMorningSymptom = async (database: SqlDatabase) => {
  const { instant, symptom } = earlyMorning;
  await createRecordRepository(database).put('symptom_entry', {
    id: 'synthetic-early-symptom',
    effectiveAt: instant,
    recordedAt: instant,
    ingestedAt: instant,
    provenance: reportObservation.provenance,
    reviewState: reportObservation.reviewState,
    status: 'active',
    description: symptom,
    severity: 3,
  });
};

const moment =
  /\d{4}-\d{2}-\d{2}T[\d:.]+Z|\d{4}년 \d{1,2}월 \d{1,2}일 \d{2}:\d{2}/gu;

/** What a model that copies its material writes about the symptom: the moment
 * that its entry holds, in whatever form the material has. */
export function repeatedSymptomTime(body: string) {
  const plain = body.replaceAll('\\', '');
  const at = plain.lastIndexOf(earlyMorning.symptom);
  const opens = Math.max(
    plain.lastIndexOf('[', at),
    plain.lastIndexOf('{', at),
  );
  const length = plain.slice(at).search(/[\]}]/u);
  const [time] = plain.slice(opens, at + length).match(moment) ?? [];
  if (at < 0 || !time) throw new Error('The material has no symptom time.');
  return `${time}에 기록된 증상이 있어요.`;
}

/** What a model that copies its material writes about the time of the weight. */
export function repeatedWeightTime(body: string) {
  const plain = body.replaceAll('\\', '');
  const found = new RegExp(
    // Only a moment with a clock: the day of the largest value stands alone.
    `${earlyMorning.kilograms},"(?:occurredAt":")?([^"]+:[^"]+)"`,
    'u',
  ).exec(plain);
  if (!found) throw new Error('The material has no time for the weight.');
  return `${found[1]}에 잰 체중이 ${earlyMorning.kilograms} kg이에요.`;
}

/** The stored names of the counts of doses, as a field or as a column. */
export const expectDoseCountWords = (text: string) =>
  expect(text).not.toMatch(/"(?:taken|skipped)\\*"/u);

/** A stored instant, a stored unit, minutes with decimals, or a stored name
 * of a field that a person reads by name. */
export function expectAppWords(text: string) {
  expect(text).not.toMatch(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/u);
  expect(text).not.toMatch(/count\/min|\d count\b|"count"|\bBPM\b/u);
  expect(text).not.toMatch(/inutes\\*":-?\d|econds\\*":-?\d/u);
  expect(text).not.toMatch(/\d (?:min|s)\b|\bworkout_duration\b/u);
  expect(text).not.toMatch(
    /"(?:amount|description|effectiveAt|occurredAt|severity)\\*":/u,
  );
  expectDoseCountWords(text);
}
