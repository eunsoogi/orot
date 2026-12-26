import { materialValues } from '../materialValues';
import { compactAppleEvidenceMessage } from '../../../providers/apple/compactEvidenceMessage';
import { createHealthContextTool } from '../../../conversationTools/healthContextTool';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { healthContextDays } from '../../../healthEvidence/healthContext/window';
import type { HealthContextReader } from '../../../healthEvidence/healthContext/reader';
import type { EvidenceSearchRequest } from '@orot/agent-runtime';
import { revalidateWithLocalDeletionGuard } from '../deletionAwareEvidence';

const request: EvidenceSearchRequest = {
  input: {},
  operationRunId: 'synthetic',
  operationKey: 'chosen-call',
  allowedScope: { sourceKinds: ['personal_record'] },
  resultLimit: 8,
  maxPayloadBytes: 20_480,
  signal: new AbortController().signal,
};
function fixture() {
  const read = jest.fn<
    ReturnType<HealthContextReader>,
    Parameters<HealthContextReader>
  >(async (window, _topics) => ({
    window,
    days: healthContextDays(window),
    quantities: [],
    medications: [],
    sleep: [],
    symptoms: { entryCount: 0, recordedDays: 0, latest: [] },
    limitations: [],
    mutationGeneration: 1,
    deletionGeneration: 0,
  }));
  const registry = new LocalEvidenceReferenceRegistry();
  return {
    read,
    registry,
    tool: createHealthContextTool(
      read,
      registry,
      'disease',
      false,
      async () => ({
        fromInclusive: '2025-01-01T00:00:00Z',
        toExclusive: '2026-01-01T00:00:00Z',
        timeZone: 'UTC',
      }),
    ),
  };
}

test('does not read before model selection, defaults to available history and reads only chosen topics', async () => {
  const f = fixture();
  expect(f.read).not.toHaveBeenCalled();
  const result = await f.tool.search({
    ...request,
    input: { topics: ['medications', 'measurements'] },
  });
  if ('status' in result) throw new Error('Expected period evidence');
  expect(result.items).toHaveLength(2);
  expect(f.read).toHaveBeenCalledTimes(2);
  expect(healthContextDays(f.read.mock.calls[0]![0])).toHaveLength(365);
  expect(f.read.mock.calls.map(call => call[1])).toEqual([
    ['medications'],
    ['measurements'],
  ]);
  expect(JSON.stringify(result)).not.toContain('health_context_period');
  expect(
    await revalidateWithLocalDeletionGuard(
      result.items,
      request.signal,
      (refs, signal) => f.registry.revalidateEvidence(refs, signal),
      ref => f.registry.resolve(ref),
    ),
  ).toBe(true);
});

test('does not widen a source/time restriction and rejects invalid or malformed tool arguments', async () => {
  const f = fixture();
  for (const input of [
    { days: 0 },
    { days: '30' },
    { topics: ['anything'] },
    { topics: [] },
    { extra: true },
  ])
    expect(f.tool.parseInput(input)).toBeUndefined();
  const result = await f.tool.search({
    ...request,
    allowedScope: { sourceKinds: ['personal_record'], sourceIds: ['s1'] },
  });
  if ('status' in result) throw new Error('Expected coverage');
  expect(result.items).toHaveLength(0);
  expect(result.coverage[0]?.truncated).toBe(true);
  expect(f.read).not.toHaveBeenCalled();
  const invalid = {
    sourceKind: 'personal_record' as const,
    sourceId: 'fake',
    evidenceId: 'fake',
    sourceRevision: '1',
    evidenceRevision: '1',
    reviewState: 'unknown' as const,
    effectiveTime: null,
    locator: { kind: 'health_context_period', version: 1, topic: 'anything' },
  };
  const validate = jest.fn(async () => true);
  expect(
    await revalidateWithLocalDeletionGuard(
      [invalid],
      request.signal,
      validate,
      ref => ref,
    ),
  ).toBe(false);
  expect(validate).not.toHaveBeenCalled();
});

test.each(['disease', 'rag', 'visit'] as const)(
  'the shared %s tool calculates the requested facts and retains source scope',
  async feature => {
    const f = fixture();
    const read: HealthContextReader = async (...args) => {
      const report = await f.read(...args);
      return {
        ...report,
        quantities: [
          {
            concept: 'body_mass',
            unit: 'kg',
            source: 'private-mock-device',
            days: report.days.map((day, i) => ({
              date: day.date,
              samples: 1,
              minimum: i + 1,
              maximum: i + 1,
              mean: i + 1,
              sum: i + 1,
              latest: i + 1,
              firstAt: day.fromInclusive,
              lastAt: day.fromInclusive,
            })),
          },
        ],
      };
    };
    const tool = createHealthContextTool(
      read,
      f.registry,
      feature,
      false,
      async () => ({
        fromInclusive: '2025-01-01T00:00:00Z',
        toExclusive: '2026-01-01T00:00:00Z',
        timeZone: 'UTC',
      }),
    );
    const input = {
      topics: ['measurements'],
      detail: 'daily',
      numeric: {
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
    };
    expect(tool.parseInput(input)).toMatchObject({ numeric: input.numeric });
    const compact = {
      ...input,
      numeric:
        'diff:2025-01-01,2025-01-08,2025-01-08,2025-01-15;count:body_mass,kg,gt,10',
    };
    expect(tool.parseInput(compact)).toMatchObject({
      numeric: compact.numeric,
    });
    const result = await tool.search({ ...request, input: compact });
    if ('status' in result) throw new Error('Expected period evidence');
    const item = result.items[0]!;
    expect(
      JSON.parse(
        materialValues(item.content).replace(/^health_context: /u, ''),
      ),
    ).toMatchObject({
      calendarDays: 365,
      detailRowsOmitted: { requested: 'daily' },
      quantities: [
        {
          recordedDays: 365,
          minimumSampleDate: '2025-01-01',
          maximumSampleDate: '2025-12-31',
          requestedComparison: { difference: 7 },
          thresholdDays: { matchingDays: 355 },
        },
      ],
    });
    expect(item.content).not.toContain('private-mock-device');
    const mismatch = await tool.search({
      ...request,
      input: {
        ...input,
        numeric: { threshold: { ...input.numeric.threshold, unit: 'lb' } },
      },
    });
    if ('status' in mismatch)
      throw new Error('Expected explicit numeric unavailability');
    expect(
      JSON.parse(
        materialValues(mismatch.items[0]!.content).replace(
          /^health_context: /u,
          '',
        ),
      ),
    ).toMatchObject({
      numericUnavailable: {
        threshold: 'not_available_in_selected_topic_and_period',
      },
      quantities: [{ unit: 'kg' }],
    });
    expect(mismatch.items[0]!.content).not.toContain('matchingDays');
    expect(
      compactAppleEvidenceMessage(
        JSON.stringify({ records: mismatch.items }),
        () => true,
      ),
    ).toContain('not_available_in_selected_topic_and_period');
    expect(f.registry.resolve(item)?.locator).toMatchObject({
      kind: 'health_context_period',
      topic: 'measurements',
    });
  },
);
