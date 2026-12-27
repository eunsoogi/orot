import { materialValues } from '../materialValues';
import { createHealthContextTool } from '../../../conversationTools/healthContextTool';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { healthContextContent } from '../healthContextEvidence';
import { compactAppleEvidenceMessage } from '../../../providers/apple/compactEvidenceMessage';
import type { HealthContextReport } from '../../../healthEvidence/healthContext/types';

test('the typed-heart wire keeps the result but explicitly declines calendar calculations', async () => {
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
  // The public tool must preserve the same refusal through both parsing
  // passes. A category result cannot answer a per-day threshold question.
  const registry = new LocalEvidenceReferenceRegistry();
  const read = jest.fn(async () => report);
  const tool = createHealthContextTool(read, registry, 'rag');
  const { typedHeartRateCategory, ...period } = window;
  const input = tool.parseInput({
    window: { ...period, heartRate: typedHeartRateCategory },
    numeric: 'count:heart_rate,BPM,gt,80',
  });
  const request = {
    operationRunId: 'synthetic-numeric',
    operationKey: 'heart-rate',
    signal: new AbortController().signal,
    input: input!,
    allowedScope: { sourceKinds: ['personal_record' as const] },
    resultLimit: 1,
    maxPayloadBytes: 4096,
  };
  for (const resultLimit of [0, 1.5, Number.NaN]) {
    await expect(
      tool.search({ ...request, resultLimit }),
    ).resolves.toMatchObject({
      items: [],
      coverage: [{ gaps: ['typed_heart_rate_scope_not_admitted'] }],
    });
  }
  expect(read).not.toHaveBeenCalled();
  await expect(tool.search(request)).resolves.toMatchObject({
    items: [{ content }],
  });
  const encoded = JSON.stringify({
    records: [
      { sourceKind: 'personal_record', evidenceId: 'fixture', content },
    ],
  });
  expect(compactAppleEvidenceMessage(encoded, () => true)).toBe(encoded);
  expect(
    JSON.parse(materialValues(content).replace(/^typed_heart_rate: /u, '')),
  ).toMatchObject({
    meanBpm: 72,
    sampleCount: 2,
    numericUnavailable: { threshold: 'not_supported_for_typed_heart_rate' },
  });
  expect(content).not.toContain('matchingDays');
});
