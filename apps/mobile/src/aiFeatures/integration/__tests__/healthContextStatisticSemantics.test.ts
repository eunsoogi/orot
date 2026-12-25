import { materialValues } from '../materialValues';
import { healthContextContent } from '../healthContextEvidence';
import { healthContextDays } from '../../../healthEvidence/healthContext/window';
import type {
  HealthContextReport,
  HealthContextTopic,
} from '../../../healthEvidence/healthContext/types';

const window = {
  fromInclusive: '2026-10-01T00:00:00Z',
  toExclusive: '2026-10-02T00:00:00Z',
  timeZone: 'UTC',
};
const report: HealthContextReport = {
  window,
  days: healthContextDays(window),
  quantities: [],
  medications: [],
  sleep: [],
  symptoms: { entryCount: 0, recordedDays: 0, latest: [] },
  limitations: [],
  mutationGeneration: 1,
  deletionGeneration: 0,
};

test('carries statistic identity and the limit of sleep aggregation in tool evidence', () => {
  const source = (topic: HealthContextTopic) =>
    JSON.parse(
      materialValues(
        healthContextContent(
          { kind: 'health_context_period', version: 1, topic, window },
          report,
        ),
      ).slice('health_context: '.length),
    );
  expect(source('activity').statisticSemantics.sampleCount).toContain(
    'observation samples',
  );
  expect(source('activity').statisticSemantics.latest).toContain(
    'never a sample count',
  );
  expect(source('sleep').statisticSemantics.completeNightCoverage).toContain(
    'neither presence nor absence',
  );
});
