import { healthContextDays } from '../../healthEvidence/healthContext/window';
import type { HealthContextReport } from '../../healthEvidence/healthContext/types';
import { projectOverviewMetric } from './metricProjection';

test('combines daily body-mass readings from all scales without adding measurements', () => {
  const window = {
    fromInclusive: '2026-10-01T00:00:00Z',
    toExclusive: '2026-10-15T12:00:00Z',
    timeZone: 'UTC',
  };
  const day = (date: string, hh: string, latest: number) => ({
    date,
    samples: 1,
    minimum: latest,
    maximum: latest,
    mean: latest,
    sum: latest,
    latest,
    firstAt: `${date}T${hh}:00:00Z`,
    lastAt: `${date}T${hh}:00:00Z`,
  });
  const report: HealthContextReport = {
    window,
    days: healthContextDays(window),
    quantities: [
      {
        concept: 'body_mass',
        unit: 'kg',
        source: 'frequent-scale',
        days: [
          day('2026-10-01', '01', 72),
          day('2026-10-09', '01', 73),
          day('2026-10-13', '01', 74),
        ],
      },
      {
        concept: 'body_mass',
        unit: 'kg',
        source: 'other-scale',
        days: [
          day('2026-10-13', '02', 75),
          day('2026-10-14', '01', 76),
        ],
      },
    ],
    sleep: [],
    medications: [],
    symptoms: { entryCount: 0, recordedDays: 0, latest: [] },
    limitations: [],
    mutationGeneration: 0,
    deletionGeneration: 0,
  };
  const result = projectOverviewMetric(
    report,
    'bodyMass',
    'Both scales',
    null,
    'overview-display',
  );
  expect(result?.latest).toEqual({ date: '2026-10-14', value: 76 });
  expect(result?.days.find(item => item.date === '2026-10-13')?.value).toBe(75);
  expect(result?.days.find(item => item.date === '2026-10-12')?.value).toBeNull();
  expect(result?.comparison).toBeNull();
  expect(projectOverviewMetric(report, 'bodyMass', 'Legacy')?.latest.value).toBe(
    74,
  );
  expect(
    projectOverviewMetric(
      { ...report, quantities: [...report.quantities].reverse() },
      'bodyMass',
      'Both scales',
      null,
      'overview-display',
    ),
  ).toEqual(result);
});
