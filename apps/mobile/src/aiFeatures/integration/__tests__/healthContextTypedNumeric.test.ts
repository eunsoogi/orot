import { healthContextContent } from '../healthContextEvidence';
import { compactAppleEvidenceMessage } from '../../../providers/apple/compactEvidenceMessage';
import type { HealthContextReport } from '../../../healthEvidence/healthContext/types';

test('the typed-heart wire keeps the result but explicitly declines calendar calculations', () => {
  const window = {
    fromInclusive: '2025-01-01T10:00:00Z',
    toExclusive: '2025-01-01T10:02:00Z',
    timeZone: 'UTC',
    typedHeartRateCategory: 'ordinary_average',
  } as const;
  const scope = {
    kind: 'health_context_period',
    version: 1,
    topic: 'measurements',
    window,
  } as const;
  const report: HealthContextReport = {
    window,
    days: [],
    quantities: [],
    medications: [],
    sleep: [],
    symptoms: { entryCount: 0, recordedDays: 0, latest: [] },
    limitations: [],
    mutationGeneration: 1,
    deletionGeneration: 0,
    typedHeartRate: {
      category: 'ordinary_average',
      unit: 'BPM',
      meanBpm: 72,
      sampleCount: 2,
      membershipRevision: 'synthetic-membership',
    },
  };
  const content = healthContextContent(scope, report, 'summary', false, {
    threshold: {
      concept: 'heart_rate',
      unit: 'BPM',
      operator: 'gt',
      value: 80,
    },
  });
  const encoded = JSON.stringify({
    records: [
      { sourceKind: 'personal_record', evidenceId: 'fixture', content },
    ],
  });
  expect(compactAppleEvidenceMessage(encoded, () => true)).toBe(encoded);
  expect(JSON.parse(content.replace(/^typed_heart_rate: /u, ''))).toMatchObject(
    {
      meanBpm: 72,
      sampleCount: 2,
      numericUnavailable: { threshold: 'not_supported_for_typed_heart_rate' },
    },
  );
  expect(content).not.toContain('matchingDays');
});
