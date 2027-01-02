import { sourcesOpen } from '../testSupport/sourcesOpen';
import {
  MAX_MULTI_AGENT_BUDGET,
  validateEvidenceBatch,
  type EvidenceSearchRequest,
} from '@orot/agent-runtime';
import type { JsonObject } from '@orot/model-runtime';
import { createHealthContextTool } from '../../../conversationTools/healthContextTool';
import type { HealthContextReader } from '../../../healthEvidence/healthContext/reader';
import { healthContextDays } from '../../../healthEvidence/healthContext/window';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';

const timeRange = {
  fromInclusive: '2035-01-01T00:00:00.000Z',
  toExclusive: '2035-01-29T00:00:00.000Z',
};
const available = {
  fromInclusive: '2034-06-01T00:00:00.000Z',
  toExclusive: '2035-02-10T00:00:00.000Z',
  timeZone: 'UTC',
};

function fixture() {
  const read = jest.fn<
    ReturnType<HealthContextReader>,
    Parameters<HealthContextReader>
  >(async window => ({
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
  const tool = createHealthContextTool(
    read,
    registry,
    'rag',
    async () => available,
  );
  const allowedScope: EvidenceSearchRequest['allowedScope'] = {
    sourceKinds: ['personal_record'],
    timeRange,
  };
  const search = async (
    input: JsonObject,
    scope: EvidenceSearchRequest['allowedScope'] = allowedScope,
  ) => {
    const parsed = tool.parseInput(input);
    if (!parsed) throw new Error('Expected a valid read');
    const batch = await tool.search({
      input: parsed,
      operationRunId: 'synthetic',
      operationKey: 'chosen-call',
      allowedScope: scope,
      resultLimit: 6,
      maxPayloadBytes: 1_000_000,
      executionLimits: 'unbounded',
      signal: new AbortController().signal,
    });
    if ('status' in batch) throw new Error('Expected period evidence');
    // The unchanged shared rule every tool result must pass.
    expect(
      validateEvidenceBatch(batch, scope, {
        ...MAX_MULTI_AGENT_BUDGET,
        executionLimits: 'unbounded',
      }),
    ).toBeUndefined();
    return batch;
  };
  return { read, registry, search };
}

test.each([
  [
    'an explicit period equal to the bound',
    { window: { ...timeRange, timeZone: 'UTC' } },
    timeRange,
    [],
  ],
  [
    'an explicit period inside the bound',
    {
      window: {
        fromInclusive: '2035-01-08T00:00:00.000Z',
        toExclusive: '2035-01-15T00:00:00.000Z',
        timeZone: 'UTC',
      },
    },
    {
      fromInclusive: '2035-01-08T00:00:00.000Z',
      toExclusive: '2035-01-15T00:00:00.000Z',
    },
    [],
  ],
  [
    'an explicit period that starts before the bound',
    {
      window: {
        fromInclusive: '2034-12-01T00:00:00.000Z',
        toExclusive: '2035-01-08T00:00:00.000Z',
        timeZone: 'UTC',
      },
    },
    {
      fromInclusive: timeRange.fromInclusive,
      toExclusive: '2035-01-08T00:00:00.000Z',
    },
    ['requested_period_limited_to_allowed_period'],
  ],
  ['no period', {}, timeRange, []],
])('a bounded read of %s stays inside it', async (_, input, period, gaps) => {
  const f = fixture();
  const batch = await f.search({ topics: ['sleep', 'activity'], ...input });
  expect(f.read).toHaveBeenCalledTimes(2);
  for (const [window] of f.read.mock.calls)
    expect(window).toMatchObject(period);
  expect(batch.items).toHaveLength(2);
  expect(batch.coverage).toEqual([
    expect.objectContaining({
      requestedTimeRange: timeRange,
      coveredTimeRange: period,
      gaps,
      truncated: false,
      returnedCount: 2,
    }),
  ]);
  for (const item of batch.items)
    expect(item.effectiveTime).toBe(period.fromInclusive);
  await expect(
    sourcesOpen(f.registry, batch.items, new AbortController().signal),
  ).resolves.toBe(true);
});

test('relative days count back from the end of the bound, never from today', async () => {
  const f = fixture();
  await f.search({ topics: ['sleep'], days: 7 });
  const [window] = f.read.mock.calls[0]!;
  expect(window.toExclusive).toBe(timeRange.toExclusive);
  expect(Date.parse(window.fromInclusive)).toBeGreaterThanOrEqual(
    Date.parse(timeRange.fromInclusive),
  );
  expect(healthContextDays(window)).toHaveLength(7);
});

test('a period outside the bound reads nothing and says so', async () => {
  const f = fixture();
  const batch = await f.search({
    topics: ['sleep'],
    window: {
      fromInclusive: '2034-11-01T00:00:00.000Z',
      toExclusive: '2034-12-01T00:00:00.000Z',
      timeZone: 'UTC',
    },
  });
  expect(f.read).not.toHaveBeenCalled();
  expect(batch.items).toEqual([]);
  expect(batch.coverage).toEqual([
    expect.objectContaining({
      requestedTimeRange: timeRange,
      gaps: ['requested_period_outside_allowed_period'],
    }),
  ]);
});

test('a source-only bound is still refused before any read', async () => {
  const f = fixture();
  const batch = await f.search(
    { topics: ['sleep'] },
    { sourceKinds: ['personal_record'], sourceIds: ['s1'], timeRange },
  );
  expect(f.read).not.toHaveBeenCalled();
  expect(batch.items).toEqual([]);
});

test('an unbounded read keeps its undated aggregate and coverage', async () => {
  const f = fixture();
  const batch = await f.search(
    { topics: ['sleep'] },
    { sourceKinds: ['personal_record'] },
  );
  expect(batch.items[0]?.effectiveTime).toBeNull();
  expect(batch.coverage[0]).not.toHaveProperty('requestedTimeRange');
  expect(batch.coverage[0]).not.toHaveProperty('coveredTimeRange');
});
