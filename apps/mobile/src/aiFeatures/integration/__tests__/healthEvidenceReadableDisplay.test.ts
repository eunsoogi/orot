import type { EvidenceSourceDocument } from '../evidenceRegistry';
import type { HealthContextReport } from '../../../healthEvidence/healthContext/types';
import { t } from '../../../i18n';
import { presentEvidenceSource } from '../evidenceSourcePresentation';
import { presentEvidenceSourceForDisplay } from '../medicalDocumentSourcePresentation';

import {
  syntheticHealthMeasurement,
  syntheticMeasurementTime as at,
  syntheticWorkoutDuration as duration,
} from '../testSupport/healthMeasurementSourceFixture';

const bpm = 98.8371462251;
const mass = 63.1254311541;
test.each([
  ['workout_duration', duration, 'min', '기록된 운동 시간', '1시간 14분'],
  ['workout_duration', 0.24, 'min', '기록된 운동 시간', '0.24분'],
  ['workout_duration', 0, 'min', '기록된 운동 시간', '0분'],
  ['sleep', 0.31, 'min', '수면', '0.31분'],
  ['heart_rate', bpm, 'count/min', '심박수', '98 BPM'],
  ['body_mass', mass, 'kg', '체중', '63.13 kg'],
  ['blood_pressure_systolic', 128.25, 'mmHg', '수축기 혈압', '128.25 mmHg'],
  ['step_count', 0, 'count', '걸음 수', '0걸음'],
  ['future_storage_metric', 0, 'custom', '건강 측정', '0 custom'],
])(
  'formats %s only for display, never mutating its source (%s %s)',
  (concept, amount, unit, heading, value) => {
    const document = syntheticHealthMeasurement(concept, amount, unit);
    const modelBefore = presentEvidenceSource(document);
    const exact = JSON.stringify(document);
    if (concept === 'workout_duration')
      expect(modelBefore[0]?.hero).toMatchObject({
        heading: 'workout_duration',
        value: `${amount} min`,
      });
    if (concept === 'heart_rate')
      expect(modelBefore[0]?.hero?.value).toBe(`${bpm} 회/분`);
    const visible = presentEvidenceSourceForDisplay(document)[0];
    expect(visible?.hero).toMatchObject({ heading, value });
    expect(JSON.stringify(document)).toBe(exact);
    expect(presentEvidenceSource(document)).toEqual(modelBefore);
    expect(JSON.stringify(modelBefore)).toContain(String(amount));
  },
);

function aggregate(): EvidenceSourceDocument {
  const window = {
    fromInclusive: '2035-02-01T00:00:00.000Z',
    toExclusive: '2035-02-15T00:00:00.000Z',
    timeZone: 'UTC',
  };
  const days = Array.from({ length: 14 }, (_, index) => ({
    date: `2035-02-${String(index + 1).padStart(2, '0')}`,
    fromInclusive: window.fromInclusive,
    toExclusive: window.toExclusive,
    partial: false,
  }));
  const day = (date: string, value: number) => ({
    date,
    samples: 1,
    minimum: value,
    maximum: value,
    mean: value,
    sum: value,
    latest: value,
    firstAt: at,
    lastAt: at,
  });
  const report: HealthContextReport = {
    window,
    days,
    quantities: [
      {
        concept: 'workout_duration',
        unit: 'min',
        source: 'synthetic-sensor',
        days: [day(days[0]!.date, 0), day(days[13]!.date, duration)],
      },
      {
        concept: 'heart_rate',
        unit: 'count/min',
        source: 'synthetic-sensor',
        days: [day(days[13]!.date, bpm)],
      },
      {
        concept: 'future_storage_metric',
        unit: 'custom',
        source: 'synthetic-sensor',
        days: [],
      },
    ],
    medications: [],
    sleep: [],
    symptoms: { entryCount: 0, recordedDays: 0, latest: [] },
    limitations: [],
    mutationGeneration: 0,
    deletionGeneration: 0,
  };
  return {
    sourceKind: 'health_context_period',
    report,
    scope: {
      kind: 'health_context_period',
      version: 1,
      topic: 'activity',
      window,
    },
    filterRedacted: true,
  };
}

test('the period viewer formats all displayed quantities but retains raw model values, original dates and redaction', () => {
  const doc = aggregate();
  const model = presentEvidenceSource(doc);
  const [period, workouts, heart, unknown] =
    presentEvidenceSourceForDisplay(doc);
  expect(period).toEqual(model[0]);
  const row = (label: string) =>
    workouts?.rows.find(item => item.label === label)?.value;
  expect(workouts?.title).toContain('기록된 운동 시간');
  expect(row(t('healthContextCopy.meanDailySampleSum'))).toBe('37분');
  expect(row(t('healthContextCopy.sampleRange'))).toBe('0분 ~ 1시간 14분');
  expect(row(t('healthContextCopy.comparisonWeek'))).toBe(
    '+1시간 14분 기록 1일 / 1일',
  );
  const latest = row(t('healthContextCopy.latestMeasurement'));
  expect(latest).toBe(
    model[1]?.rows
      .find(item => item.label === t('healthContextCopy.latestMeasurement'))
      ?.value.replace(`${duration} min`, '1시간 14분'),
  );
  expect(heart?.rows).toContainEqual({
    label: t('healthContextCopy.sampleRange'),
    value: '98 BPM',
  });
  expect(unknown?.title).toContain('건강 측정');
  expect(JSON.stringify(unknown)).not.toMatch(
    /future_storage_metric|null custom|undefined custom/,
  );
  expect(
    unknown?.rows.some(
      item => item.label === t('healthContextCopy.latestMeasurement'),
    ),
  ).toBe(false);
  expect(
    unknown?.rows.some(
      item => item.label === t('healthContextCopy.comparisonWeek'),
    ),
  ).toBe(false);
  expect(JSON.stringify(model)).toContain(`${duration} min`);
  expect(JSON.stringify(model)).toContain('future_storage_metric');
  expect(presentEvidenceSource(doc)).toEqual(model);
});
