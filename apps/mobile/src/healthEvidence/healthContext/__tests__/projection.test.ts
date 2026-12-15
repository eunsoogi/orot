import { compactReportToolFacts } from '../reportToolProjection';
import { projectHealthContext } from '../projection';
import { healthContextDays } from '../window';
import type { HealthContextReport } from '../types';

const window = {
  fromInclusive: '2026-10-01T00:00:00Z',
  toExclusive: '2026-10-15T12:00:00Z',
  timeZone: 'UTC',
};
const report: HealthContextReport = {
  window,
  days: healthContextDays(window),
  quantities: [
    {
      concept: 'heart_rate',
      unit: 'count/min',
      source: 'private-sensor-identity',
      days: [
        {
          date: '2026-10-01',
          samples: 100,
          minimum: 60,
          maximum: 60,
          mean: 60,
          sum: 6000,
          latest: 60,
          firstAt: '2026-10-01T00:00:00Z',
          lastAt: '2026-10-01T01:00:00Z',
        },
        {
          date: '2026-10-08',
          samples: 1,
          minimum: 100,
          maximum: 100,
          mean: 100,
          sum: 100,
          latest: 100,
          firstAt: '2026-10-08T00:00:00Z',
          lastAt: '2026-10-08T00:00:00Z',
        },
        {
          date: '2026-10-15',
          samples: 1,
          minimum: 200,
          maximum: 200,
          mean: 200,
          sum: 200,
          latest: 200,
          firstAt: '2026-10-15T00:00:00Z',
          lastAt: '2026-10-15T00:00:00Z',
        },
      ],
    },
  ],
  medications: [],
  sleep: [],
  symptoms: { entryCount: 0, recordedDays: 0, latest: [] },
  limitations: [],
  mutationGeneration: 123,
  deletionGeneration: 45,
};

test('uses equal daily weighting and coverage-aware comparisons excluding a partial today', () => {
  const projection = projectHealthContext(report);
  expect(projection.quantities[0]).toMatchObject({
    sampleCount: 102,
    recordedDays: 3,
    missingCalendarDays: 12,
    meanOfRecordedDailyMeans: 120,
    comparison: {
      previousMean: 60,
      recentMean: 100,
      difference: 40,
      previousRecordedDays: 1,
      recentRecordedDays: 1,
    },
  });
  const content = JSON.stringify(projection);
  expect(content).not.toContain('private-sensor-identity');
  expect(content).not.toContain('mutationGeneration');
  expect(content).not.toContain('deletionGeneration');
  expect(content).not.toContain('"days":');
  expect(
    projectHealthContext(report, 'daily').quantities[0]?.days,
  ).toHaveLength(3);
});

test('unknown or awake-only samples never become zero-sleep days in a duration mean', () => {
  const projection = projectHealthContext({
    ...report,
    sleep: [
      {
        date: '2026-10-01',
        asleepSeconds: 0,
        sampleCount: 1,
        stages: { unsupported: 600 },
        overlappingStageSeconds: 0,
      },
      {
        date: '2026-10-02',
        asleepSeconds: 3600,
        sampleCount: 1,
        stages: { asleepCore: 3600 },
        overlappingStageSeconds: 0,
      },
    ],
  });
  expect(projection.sleep).toMatchObject({
    recordedDays: 1,
    meanRecordedDailyMinutes: 60,
  });
});

test('keeps metric identity and counts, factors comparison dates and discloses omitted sensors', () => {
  const series = report.quantities[0]!;
  const projected = projectHealthContext({
    ...report,
    quantities: [
      { ...series, days: series.days.slice(0, 1) },
      series,
      { ...series, days: series.days.slice(0, 2) },
      { ...series, concept: 'steps', days: [] },
    ],
  });
  const compact = compactReportToolFacts('measurements', projected);
  expect(compact).toMatchObject({
    comparisonDates: {
      previousDates: projected.quantities[0]!.comparison.previousDates,
      recentDates: projected.quantities[0]!.comparison.recentDates,
    },
    quantities: [
      { sensorSeries: 2, sampleCount: 102, comparison: { difference: 40 } },
      { sensorSeries: 3, sampleCount: 101 },
      { sensorSeries: 4, sampleCount: 0, latest: null },
    ],
    omittedSensorSeriesByConcept: [{ concept: 'heart_rate', count: 1 }],
  });
  expect(JSON.stringify(compact).match(/"previousDates"/g)).toHaveLength(1);
  expect(JSON.stringify(compact).length).toBeLessThan(
    JSON.stringify(projected.quantities).length,
  );
  expect(projected.quantities).toHaveLength(4);
});

test('caps optional catalog and recent exemplars without suppressing medication evidence or symptom totals', () => {
  const catalog = Array.from({ length: 9 }, (_, index) => ({
    identity: String(index),
    name: 'Synthetic ' + index,
    source: 'healthkit_registration' as const,
    taken: 0,
    skipped: 0,
    otherDoseRecords: 0,
    daysWithDoseRecords: 0,
  }));
  const projected = projectHealthContext({
    ...report,
    medications: [
      ...catalog,
      { ...catalog[0]!, name: 'Scheduled', scheduleRegistered: true },
      { ...catalog[0]!, name: 'Observed dose', taken: 1 },
      {
        ...catalog[0]!,
        name: 'Confirmed',
        source: 'current_user_confirmation',
      },
    ],
    symptoms: {
      entryCount: 8,
      recordedDays: 1,
      latest: catalog.slice(0, 8).map(row => ({
        effectiveAt: window.fromInclusive,
        description: row.name,
      })),
    },
  });
  const medication = compactReportToolFacts('medications', projected);
  expect(medication).toMatchObject({
    omittedCatalogOnlyProfiles: 3,
    medications: expect.arrayContaining([
      expect.objectContaining({
        name: 'Scheduled',
        scheduleStatus: 'registered',
      }),
      expect.objectContaining({ name: 'Observed dose', taken: 1 }),
      expect.objectContaining({
        name: 'Confirmed',
        useEvidence: 'user_confirmed_current_use',
      }),
    ]),
  });
  expect(compactReportToolFacts('symptoms', projected)).toEqual({
    symptoms: {
      ...projected.symptoms,
      latest: projected.symptoms.latest.slice(0, 4),
    },
    omittedRecentSymptomEntries: 4,
  });
  expect(compactReportToolFacts('sleep', projected)).toEqual({
    sleep: projected.sleep,
  });
  expect(
    compactReportToolFacts(
      'activity',
      projectHealthContext({ ...report, quantities: [] }),
    ),
  ).toEqual({ quantities: [] });
});

test('does not grow a sparse payload to factor dates that appear only once', () => {
  const oneSeries = projectHealthContext(report);
  expect(compactReportToolFacts('measurements', oneSeries)).toEqual({
    quantities: oneSeries.quantities,
  });
});
