import { HealthObservationSchema, SymptomEntrySchema } from '@orot/domain';
import type { DailyReportSourceRecord } from '@orot/domain';
import type { LocalHealthEvidenceRecord } from '../../../healthEvidence/localEvidenceQueries';
import { dailyReportSymptomClaim } from '../dailyReportSymptomClaim';
import { dailyReportSynthesis } from '../dailyReportSynthesis';

const metadata = (id: string, hour = '01') => ({
  id,
  effectiveAt: `2035-01-01T${hour}:00:00Z`,
  recordedAt: '2035-01-01T12:00:00Z',
  ingestedAt: '2035-01-01T12:00:00Z',
  provenance: { origin: 'user_reported', sourceRecordIds: [] },
  reviewState: { status: 'unreviewed' },
});
const measurement = (
  id: string,
  amount: number,
  hour = '01',
  unit = 'count/min',
): LocalHealthEvidenceRecord => ({
  kind: 'health_observation',
  record: HealthObservationSchema.parse({
    ...metadata(id, hour),
    observationKind: 'measurement',
    concept: 'heart_rate',
    value: { kind: 'quantity', amount, unit },
  }),
});
const sources = (
  values: LocalHealthEvidenceRecord[],
): DailyReportSourceRecord[] =>
  values.map(value => ({
    source: value.kind,
    recordId: value.record.id,
    revision: '1',
    occurrence: { startInclusive: value.record.effectiveAt! },
    ingestedAt: value.record.ingestedAt,
  }));
const summarize = (values: LocalHealthEvidenceRecord[]) =>
  dailyReportSynthesis(values, sources(values), [0]);

test('synthesizes chronological measurements rather than counting records or making medical judgments', () => {
  const result = summarize([
    measurement('late', 90.52999999999999, '09'),
    measurement('early', 70.17999999999996),
  ]);
  expect(result[0]?.text).toContain(
    '첫 기록은 70.18 회/분, 마지막 기록은 90.53 회/분. 두 기록을 비교하면 높아졌어요',
  );
  expect(result[0]?.text).toContain('오늘 심박수 기록을 비교했어요');
  expect(result[0]?.sourceReferences.map(ref => ref.recordId)).toEqual([
    'early',
    'late',
  ]);
});
test('single and empty samples do not invent baselines or reassurance', () => {
  expect(summarize([])).toEqual([]);
  expect(
    summarize([measurement('only', 72.17999999999996)])[0]?.text,
  ).toContain('72.18 회/분.');
});
test('equal endpoints do not claim an unobserved stable day', () => {
  const result = summarize([
    measurement('a', 72),
    measurement('b', 99, '05'),
    measurement('c', 72, '09'),
  ]);
  expect(result[0]?.text).toContain(
    '첫 기록과 마지막 기록은 같았어요: 72 회/분.',
  );
});
test('conflicting same-time readings are not interpreted as trends', () => {
  const result = summarize([
    measurement('a', 70),
    measurement('b', 90),
    measurement('c', 80, '09'),
  ]);
  expect(result[0]?.text).toContain('변화 방향을 판단하지 않았어요');
  expect(result[0]?.sourceReferences).toHaveLength(3);
});
test('different units do not create a comparison', () => {
  const result = summarize([
    measurement('a', 70),
    measurement('b', 1.2, '09', 'count/s'),
  ]);
  expect(result).toHaveLength(2);
  expect(result.every(item => item.text.includes('오늘 기록된 심박수:'))).toBe(
    true,
  );
});
test('distinguishes reported active and resolved symptoms without inventing their cause', () => {
  const values: LocalHealthEvidenceRecord[] = [
    {
      kind: 'symptom_entry',
      record: SymptomEntrySchema.parse({
        ...metadata('active'),
        description: '합성 두통',
        status: 'active',
      }),
    },
    {
      kind: 'symptom_entry',
      record: SymptomEntrySchema.parse({
        ...metadata('resolved'),
        description: '합성 메스꺼움',
        status: 'resolved',
        resolvedAt: '2035-01-01T09:00:00Z',
      }),
    },
  ];
  const result = summarize(values);
  expect(result[0]?.text).toContain('‘합성 두통’ 증상이 지속 중');
  expect(result[0]?.text).toContain(
    '‘합성 메스꺼움’ 증상은 해소된 것으로 기록',
  );
  expect(result[0]?.sourceReferences).toHaveLength(2);
  const focused = dailyReportSynthesis(values, sources(values), [0], true);
  expect(
    focused.map(item => item.sourceReferences.map(ref => ref.recordId)),
  ).toEqual([['active']]);
  expect(focused[0]?.text).not.toContain('합성 메스꺼움');
  const resolved = values.slice(1);
  expect(dailyReportSynthesis(resolved, sources(resolved), [0], true)).toEqual(
    [],
  );
  expect(
    dailyReportSymptomClaim(resolved, sources(resolved), 'resolved'),
  ).toEqual({
    text: expect.stringContaining('합성 메스꺼움'),
    sourceReferences: [{ source: 'symptom_entry', recordId: 'resolved' }],
  });
});
test('rejects a source identity mismatch', () => {
  const values = [measurement('a', 72)];
  expect(() =>
    dailyReportSynthesis(
      values,
      [{ ...sources(values)[0]!, recordId: 'other' }],
      [0],
    ),
  ).toThrow('Snapshot source mismatch');
});

test.each(['sourceIdentifier', 'productType', 'device'] as const)(
  'keeps different %s sources separate even with matching names',
  field => {
    const values = [measurement('a', 70), measurement('b', 90, '09')];
    values.forEach((item, index) => {
      item.record.provenance = {
        origin: 'imported',
        sourceRecordIds: [],
        source: {
          system: 'healthkit',
          sourceName: 'Health',
          sourceIdentifier: 'same.app',
          ...(field === 'sourceIdentifier'
            ? { sourceIdentifier: `app.${index}` }
            : field === 'productType'
              ? { productType: `Watch${index}` }
              : { device: { model: `Device${index}` } }),
        },
      };
    });
    const result = summarize(values);
    expect(result).toHaveLength(2);
    expect(
      result.every(item => item.text.includes('오늘 기록된 심박수:')),
    ).toBe(true);
  },
);

test('does not compare imported samples lacking a stable source identifier', () => {
  const values = [measurement('a', 70), measurement('b', 90, '09')];
  values.forEach(item => {
    item.record.provenance = {
      origin: 'imported',
      sourceRecordIds: [],
      source: { system: 'healthkit', sourceName: 'Health' },
    };
  });
  expect(summarize(values)).toHaveLength(2);
});

test.each([
  ['step_count', false],
  ['step_count', true],
  ['heart_rate', true],
])('does not infer direction from %s interval=%s', (concept, interval) => {
  const values = [
    measurement('a', 1000, '01', 'count'),
    measurement('b', 50, '09', 'count'),
  ];
  values.forEach((item, index) => {
    if (item.kind !== 'health_observation') throw new Error('fixture');
    item.record.concept = String(concept);
    if (interval)
      item.record.endedAt = index
        ? '2035-01-01T09:01:00Z'
        : '2035-01-01T02:00:00Z';
  });
  const result = summarize(values);
  expect(result[0]?.text).toContain('증가나 감소로 해석하지 않았어요');
  expect(result[0]?.sourceReferences).toHaveLength(2);
});

test('rounds displayed Daily values without turning sub-display endpoint differences into trends', () => {
  const values = [
    measurement('a', 70.11999999999996),
    measurement('b', 70.12000000000004, '09'),
  ];
  expect(summarize(values)).toEqual([
    {
      text: '기록된 심박수 측정값은 70.12 회/분이에요.',
      sourceReferences: [
        { source: 'health_observation', recordId: 'a' },
        { source: 'health_observation', recordId: 'b' },
      ],
    },
  ]);
});
test.each([
  [
    [62.19999999999996, 81.76666666666667],
    '심박수 기록은 62.2~81.77 회/분 범위였어요.',
  ],
  [[70.17999999999996], '기록된 심박수 측정값은 70.18 회/분이에요.'],
  [
    [70.11999999999996, 70.12000000000004],
    '기록된 심박수 측정값은 70.12 회/분이에요.',
  ],
] as const)(
  'keeps readable measured Daily observations with exact source records',
  (amounts, text) => {
    const values = amounts.map((amount, index) =>
      measurement(`pulse-${index}`, amount, index === 0 ? '01' : '08'),
    );
    expect(
      dailyReportSynthesis(values, sources(values), [0], 'routine'),
    ).toEqual([
      {
        text,
        concept: '심박수',
        sourceReferences: sources(values).map(({ source, recordId }) => ({
          source,
          recordId,
        })),
      },
    ]);
  },
);
