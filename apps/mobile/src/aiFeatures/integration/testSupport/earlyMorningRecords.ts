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
 * that stands nearest to it, in whatever form the material has. */
export function repeatedSymptomTime(body: string) {
  const plain = body.replaceAll('\\', '');
  const at = plain.lastIndexOf(earlyMorning.symptom);
  const distance = ({ index }: RegExpMatchArray) => Math.abs(index! - at);
  const [nearest] = [...plain.matchAll(moment)].sort(
    (left, right) => distance(left) - distance(right),
  );
  if (at < 0 || !nearest) throw new Error('The material has no symptom time.');
  return `${nearest[0]}에 기록된 증상이 있어요.`;
}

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
  expect(text).not.toMatch(/count\/min|\d count\b|"count"|\bBPM\b/u);
  expect(text).not.toMatch(
    /"(?:occurredAt|effectiveAt|sampleCount|recordedDays|minimumSample|maximumSample|severity|asleepSeconds)\\*":/u,
  );
}
