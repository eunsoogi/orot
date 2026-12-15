import { computeHealthNumericFacts } from '../numericProjection';
import { projectHealthContext } from '../projection';
import { compactReportToolFacts } from '../reportToolProjection';
import type { HealthContextReport } from '../types';

function fixture(count: number): HealthContextReport {
  const fixtureInstant = (index: number) =>
    new Date(Date.UTC(2025, 0, index + 1)).toISOString();
  const days = Array.from({ length: count }, (_, index) => ({
    date: fixtureInstant(index).slice(0, 10),
    fromInclusive: fixtureInstant(index),
    toExclusive: fixtureInstant(index + 1),
    partial: false,
  }));
  return {
    window: {
      fromInclusive: fixtureInstant(0),
      toExclusive: fixtureInstant(count),
      timeZone: 'UTC',
    },
    days,
    quantities: [
      {
        concept: 'body_mass',
        unit: 'kg',
        source: 'synthetic-private-id',
        days: days.map(({ date, fromInclusive }, index) => ({
          date,
          samples: 1,
          minimum: index + 1,
          maximum: index + 1,
          mean: index + 1,
          sum: index + 1,
          latest: index + 1,
          firstAt: fromInclusive,
          lastAt: fromInclusive,
        })),
      },
    ],
    medications: [],
    sleep: [],
    symptoms: { entryCount: 0, recordedDays: 0, latest: [] },
    limitations: [],
    mutationGeneration: 0,
    deletionGeneration: 0,
  };
}

test.each([30, 90, 365])(
  'bounds %i days without changing the computed values',
  count => {
    const source = fixture(count);
    const result = projectHealthContext(source, 'daily', {
      comparison: {
        before: { fromDate: '2025-01-01', toDateExclusive: '2025-01-08' },
        after: { fromDate: '2025-01-08', toDateExclusive: '2025-01-15' },
      },
      threshold: {
        concept: 'body_mass',
        unit: 'kg',
        operator: 'gt',
        value: 10,
      },
    });
    expect(result.quantities[0]).toMatchObject({
      minimumSample: 1,
      minimumSampleDate: '2025-01-01',
      maximumSample: count,
      maximumSampleDate: source.days.at(-1)?.date,
      recordedDays: count,
      meanOfRecordedDailyMeans: (count + 1) / 2,
      requestedComparison: {
        before: { mean: 4 },
        after: { mean: 11 },
        difference: 7,
      },
      thresholdDays: { recordedDays: count, matchingDays: count - 10 },
    });
    expect(result.quantities[0]?.days?.length).toBe(
      count === 30 ? 30 : undefined,
    );
    expect(result.detailRowsOmitted?.requested).toBe(
      count === 30 ? undefined : 'daily',
    );
    expect(JSON.stringify(result)).not.toContain('synthetic-private-id');
  },
);

test('does not extend scope, infer missing values, match wrong units or use a partial day', () => {
  const days = fixture(3).days.map((day, index) =>
    index === 2 ? { ...day, partial: true } : day,
  );
  const observations = [
    { date: '2025-01-01', value: Number.NaN },
    { date: '2025-01-03', value: 120 },
    { date: '2024-12-31', value: 500 },
  ];
  const comparison = {
    before: { fromDate: '2024-12-31', toDateExclusive: '2025-01-02' },
    after: { fromDate: '2025-01-02', toDateExclusive: '2025-01-04' },
  };
  const threshold = {
    concept: 'body_mass',
    unit: 'kg',
    value: 10,
    operator: 'gte',
  } as const;
  expect(
    computeHealthNumericFacts(days, observations, 'body_mass', 'kg', {
      comparison,
      threshold,
    }),
  ).toMatchObject({
    requestedComparison: null,
    thresholdDays: { recordedDays: 0, matchingDays: null },
  });
  expect(
    computeHealthNumericFacts(days, observations, 'body_mass', 'lb', {
      threshold,
    }),
  ).toEqual({});
});

test('report compaction keeps exact computed facts and the row omission notice', () => {
  const report = fixture(365);
  const first = report.quantities[0]!;
  const projection = projectHealthContext(
    {
      ...report,
      quantities: [
        first,
        { ...first, source: 'two' },
        { ...first, source: 'three' },
      ],
    },
    'daily',
    {
      comparison: {
        before: { fromDate: '2025-01-01', toDateExclusive: '2025-01-08' },
        after: { fromDate: '2025-01-08', toDateExclusive: '2025-01-15' },
      },
      threshold: {
        concept: 'body_mass',
        unit: 'kg',
        operator: 'gt',
        value: 10,
      },
    },
  );
  const compacted = compactReportToolFacts('measurements', projection);
  expect(compacted).toMatchObject({
    detailRowsOmitted: projection.detailRowsOmitted,
    omittedSensorSeriesByConcept: [{ concept: 'body_mass', count: 1 }],
    quantities: [1, 2].map(sensorSeries => ({
      sensorSeries,
      minimumSampleDate: '2025-01-01',
      requestedComparison: { difference: 7 },
      thresholdDays: { matchingDays: 355 },
    })),
  });
  expect(compactReportToolFacts('sleep', projection)).toMatchObject({
    detailRowsOmitted: projection.detailRowsOmitted,
  });
});

test('duplicate record order cannot affect comparison or threshold counts', () => {
  const days = fixture(80).days;
  const rows = [
    { date: '2025-03-08', value: 1 },
    { date: '2025-03-08', value: 100 },
    { date: '2025-03-09', value: 20 },
    { date: '2025-03-09', value: 20 },
  ];
  const evaluate = (samples: typeof rows) =>
    computeHealthNumericFacts(days, samples, 'body_mass', 'kg', {
      comparison: {
        before: { fromDate: '2025-03-08', toDateExclusive: '2025-03-09' },
        after: { fromDate: '2025-03-09', toDateExclusive: '2025-03-10' },
      },
      threshold: {
        concept: 'body_mass',
        unit: 'kg',
        operator: 'gte',
        value: 10,
      },
    });
  expect(evaluate(rows)).toEqual(evaluate(rows.slice().reverse()));
  expect(evaluate(rows)).toMatchObject({
    ambiguousNumericDaysExcluded: 1,
    requestedComparison: { difference: null },
    thresholdDays: { recordedDays: 1, matchingDays: 1 },
  });
});

test('difference uses unrounded means and ignores invalid extrema', () => {
  const report = fixture(2);
  const quantity = report.quantities[0]!;
  const [before, after] = quantity.days;
  const projected = projectHealthContext(
    {
      ...report,
      quantities: [
        {
          ...quantity,
          days: [
            { ...before!, mean: 1.004, minimum: NaN, maximum: Infinity },
            { ...after!, mean: 1.006 },
          ],
        },
      ],
    },
    'summary',
    {
      comparison: {
        before: { fromDate: '2025-01-01', toDateExclusive: '2025-01-02' },
        after: { fromDate: '2025-01-02', toDateExclusive: '2025-01-03' },
      },
    },
  );
  expect(projected.quantities[0]).toMatchObject({
    minimumSample: 2,
    maximumSample: 2,
    minimumSampleDate: '2025-01-02',
    maximumSampleDate: '2025-01-02',
    requestedComparison: {
      before: { mean: 1 },
      after: { mean: 1.01 },
      difference: 0,
    },
  });
});
