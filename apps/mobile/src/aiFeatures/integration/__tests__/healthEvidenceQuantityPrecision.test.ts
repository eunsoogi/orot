import { projectHealthContext } from '../../../healthEvidence/healthContext/projection';
import type { HealthContextReport } from '../../../healthEvidence/healthContext/types';
import { formatHealthMeasurement } from '../../../i18n/healthMeasurementDisplay';
import { t } from '../../../i18n';
import { readableHealthEvidence } from '../healthEvidenceDisplay';
import { presentHealthQuantities } from '../healthQuantityPresentation';

const window = {
  fromInclusive: '2035-02-01T00:00:00.000Z',
  toExclusive: '2035-02-02T00:00:00.000Z',
  timeZone: 'UTC',
};
const scope = {
  kind: 'health_context_period',
  version: 1,
  topic: 'activity',
  window,
} as const;
const report: HealthContextReport = {
  window,
  days: [],
  quantities: [
    { concept: 'heart_rate', unit: 'count/min', source: 'synthetic', days: [] },
  ],
  medications: [],
  sleep: [],
  symptoms: { entryCount: 0, recordedDays: 0, latest: [] },
  limitations: [],
  mutationGeneration: 0,
  deletionGeneration: 0,
};
const projection = projectHealthContext(report);
const original = projection.quantities[0]!;
type Series = typeof original;

function displaySeries(overrides: Partial<Series> = {}, model = false) {
  return presentHealthQuantities(
    {
      ...projection,
      quantities: [{ ...original, ...overrides }],
    },
    scope,
    model ? undefined : readableHealthEvidence,
  )[0]!.rows;
}

function reading(overrides: Partial<Series>, label: string, model = false) {
  return displaySeries(overrides, model).find(row => row.label === label)
    ?.value;
}

const sampleRange = t('healthContextCopy.sampleRange');
const week = t('healthContextCopy.comparisonWeek');

test('same display resolution does not report a duplicated range or hide the actual model endpoints', () => {
  const series = { minimumSample: 77.1, maximumSample: 77.9 };
  expect(reading(series, sampleRange)).toBe('약 77 BPM');
  expect(reading(series, sampleRange, true)).toBe('77.1 ~ 77.9 count/min');
  expect(
    reading({ minimumSample: 77.1, maximumSample: 77.1 }, sampleRange),
  ).toBe('77 BPM');
  expect(
    reading({ minimumSample: 77.1, maximumSample: 81.9 }, sampleRange),
  ).toBe('77 BPM ~ 81 BPM');
});

test.each([
  { minimumSample: null, maximumSample: 77.9 },
  { minimumSample: 77.1, maximumSample: NaN },
  { minimumSample: 77.1, maximumSample: Infinity },
  { minimumSample: 80.1, maximumSample: 77.9 },
])(
  'incomplete or invalid range does not display a partial endpoint: %j',
  series => {
    expect(reading(series, sampleRange)).toBe(
      t('healthContextCopy.noCalculation'),
    );
  },
);

test('a descriptive activity group can retain its count without rendering a partial range', () => {
  expect(
    reading(
      {
        activityContext: [
          {
            context: 'workout_overlap',
            minimum: 77.1,
            maximum: NaN,
            samples: 2,
          },
        ],
      },
      t('healthContextCopy.workoutOverlap'),
    ),
  ).toBe('2건');
});

test.each([
  ['heart_rate', 'count/min', 0.8, undefined],
  ['workout_duration', 'min', -0.24, undefined],
  ['heart_rate', 'count/min', 0, '0 BPM 기록 1일 / 1일'],
  ['workout_duration', 'min', 0, '0분 기록 1일 / 1일'],
  ['heart_rate', 'count/min', 1.8, '+1 BPM 기록 1일 / 1일'],
  ['workout_duration', 'min', -1.24, '-1분 기록 1일 / 1일'],
  ['blood_glucose', 'mg/dL', 0.004, '+0.004 mg/dL 기록 1일 / 1일'],
] as const)(
  'sign and display precision distinguish %s/%s/%s from zero and missing',
  (concept, unit, difference, expected) => {
    const series = {
      concept,
      unit,
      comparison: {
        ...original.comparison,
        difference,
        previousRecordedDays: 1,
        recentRecordedDays: 1,
      },
    };
    expect(reading(series, week)).toBe(expected);
    expect(reading(series, week, true)).toBe(
      `${difference > 0 ? '+' : ''}${difference} ${unit} 기록 1일 / 1일`,
    );
  },
);

test('small nonzero numeric values remain distinct from true zero', () => {
  expect(formatHealthMeasurement('blood_glucose', 0.004, 'mg/dL')).toBe(
    '0.004 mg/dL',
  );
  expect(formatHealthMeasurement('blood_glucose', 0, 'mg/dL')).toBe('0 mg/dL');
});

test.each([
  ['heart_rate', 'count/min'],
  ['resting_heart_rate', 'BPM'],
  ['walking_heart_rate_average', 'bpm'],
] as const)(
  'a sub-one BPM reading does not become a real zero: %s / %s',
  (concept, unit) => {
    expect(formatHealthMeasurement(concept, 0.75, unit)).toBe('0.75 BPM');
    expect(formatHealthMeasurement(concept, 0, unit)).toBe('0 BPM');
    expect(formatHealthMeasurement(concept, 77.9, unit)).toBe('77 BPM');
  },
);

test('a range with one zero and one nonzero BPM reading stays distinguishable', () => {
  const series = { minimumSample: 0, maximumSample: 0.75 };
  expect(reading(series, sampleRange)).toBe('0 BPM ~ 0.75 BPM');
  expect(reading(series, sampleRange, true)).toBe('0 ~ 0.75 count/min');
});
