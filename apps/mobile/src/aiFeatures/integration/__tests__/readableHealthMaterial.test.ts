import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import {
  addReadableMaterial,
  isEarlierMaterialForm,
  materialForms,
  materialValues,
} from '../materialValues';
import { materialFieldValue } from '../materialWords';
import { readableHealthMaterial } from '../readableHealthMaterial';

const seoul = (material: Record<string, unknown>) =>
  readableHealthMaterial(material, 'Asia/Seoul');

test('writes a moment on the local clock and leaves a calendar day', () => {
  expect(
    seoul({
      occurredAt: '2026-12-22T21:19:00.000Z',
      effectiveAt: '2026-12-23T06:19:00+09:00',
      partialDates: ['2026-12-10'],
    }),
  ).toEqual({
    '측정 시각': '2026년 12월 23일 06:19',
    '발생 시각': '2026년 12월 23일 06:19',
    partialDates: ['2026-12-10'],
  });
});

test('writes steps, heart rates and lengths of time in words', () => {
  expect(
    [
      { concept: 'step_count', unit: 'count', amount: 5400 },
      { concept: 'heart_rate', unit: 'count/min', amount: 78 },
      { concept: 'workout_duration', unit: 'min', amount: 95 },
    ].map(seoul),
  ).toEqual([
    { concept: '걸음 수', unit: '걸음', 수치: 5400 },
    { concept: '심박수', unit: '회/분', 수치: 78 },
    { concept: '기록된 운동 시간', 수치: '1시간 35분' },
  ]);
  expect(seoul({ sleep: { asleepSeconds: 25_920 } })).toEqual({
    sleep: { asleepSeconds: '7시간 12분' },
  });
});

test('names the severity and keeps units that a source recorded', () => {
  expect(seoul({ severity: 3 })).toEqual({ 정도: '3/10' });
  for (const [concept, unit] of [
    ['body_mass', 'kg'],
    ['blood_pressure_systolic', 'mmHg'],
    ['synthetic unknown measure', 'count'],
  ])
    expect(seoul({ concept, unit })).toHaveProperty('unit', unit);
  expect(seoul({ dose: { amount: 1, unit: 'count' } })).toEqual({
    dose: { 수치: 1, unit: 'count' },
  });
});

test('writes a period, a pair and rows of one kind without losing a value', () => {
  const period = {
    fromInclusive: '2026-12-10T14:06:00.000Z',
    toExclusive: '2026-12-22T23:58:00.000Z',
    timeZone: 'Asia/Seoul',
    dataAvailableThrough: '2026-12-22T23:58:00.000Z',
  };
  expect(seoul({ period })).toEqual({
    period: '2026년 12월 10일 23:06 ~ 2026년 12월 23일 08:58 (Asia/Seoul)',
    dataAvailableThrough: '2026년 12월 23일 08:58',
  });
  expect(
    seoul({
      minimumSample: 58,
      minimumSampleDate: '2026-12-11',
      latest: { amount: 78, occurredAt: '2026-12-22T21:19:00.000Z' },
      days: [1, 2, 3].map(day => ({
        date: `2026-12-1${day}`,
        minimum: day,
        maximum: 9,
        sampleCount: 1,
      })),
    }),
  ).toEqual({
    minimumSample: [58, '2026-12-11'],
    latest: [78, '2026년 12월 23일 06:19'],
    days: {
      shared: { maximum: 9, sampleCount: 1 },
      columns: ['date', 'minimum'],
      rows: [
        ['2026-12-11', 1],
        ['2026-12-12', 2],
        ['2026-12-13', 3],
      ],
    },
  });
  // A second reading of worded material changes nothing.
  const once = seoul({
    period,
    latest: [{ description: '합성', severity: 3 }],
  });
  expect(seoul(once)).toEqual(once);
});

test('names the counts of doses in words and reads them by both names', () => {
  const stored = { taken: 13, skipped: 0, otherDoseRecords: 1 };
  const worded = seoul(stored);
  expect(worded).toEqual({ 복용함: 13, 건너뜀: 0, otherDoseRecords: 1 });
  for (const row of [stored, worded])
    expect(
      Object.keys(stored).map(field => materialFieldValue(row, field)),
    ).toEqual([13, 0, 1]);
});

test('leaves what a person or another app wrote, and fields without a word', () => {
  const written = {
    description: 'severity 2026-12-22T21:19:00Z count/min',
    missingCalendarDays: 3,
  };
  expect(Object.values(seoul(written))).toEqual(Object.values(written));
  expect(seoul(written)).toHaveProperty('missingCalendarDays', 3);
});

test('keeps the typed values of the item and reads material saved earlier', () => {
  const stored =
    'health_context: {"topic":"measurements","period":{"fromInclusive":"2026-12-21T15:00:00.000Z","toExclusive":"2026-12-22T23:58:00.000Z","timeZone":"Asia/Seoul"},"quantities":[{"concept":"heart_rate","unit":"count/min","sampleCount":1}]}';
  const registry = new LocalEvidenceReferenceRegistry();
  const item = addReadableMaterial(registry, {
    reference: {
      sourceKind: 'personal_record',
      sourceId: 'synthetic',
      sourceRevision: '1',
      evidenceId: 'synthetic',
      evidenceRevision: '1',
      locator: { kind: 'structured_record', recordId: 'synthetic' },
      effectiveTime: null,
      reviewState: 'unknown',
    },
    content: stored,
    validate: async () => true,
    readSource: async () => ({ status: 'unavailable' }),
  });
  expect(item.content).toContain('2026년 12월 22일 00:00');
  expect(item.content).toContain('회/분');
  expect(materialValues(item.content)).toBe(stored);
  expect(isEarlierMaterialForm(item.content)).toBe(false);
  // The text of an earlier version is its own typed form.
  expect(isEarlierMaterialForm(stored)).toBe(true);
  expect(materialValues(stored)).toBe(stored);
  expect(materialForms(stored)).toEqual({
    typed: stored,
    readable: item.content,
  });
});
