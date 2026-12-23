import type {
  EvidenceSearchRequest,
  EvidenceSearchTool,
} from '@orot/agent-runtime';
import type { JsonObject } from '@orot/model-runtime';
import { LocalEvidenceReferenceRegistry } from '../../../aiFeatures/integration/evidenceRegistry';
import { createHealthContextTool } from '../../../conversationTools/healthContextTool';
import { healthContextToolDefinition } from '../../../conversationTools/healthContextToolDefinition';
import { taggedVisitPeriodTool } from '../taggedVisitPeriodTool';

const syntheticWindow = {
  fromInclusive: '2026-10-01T00:00:00+09:00',
  toExclusive: '2026-10-05T00:00:00+09:00',
  timeZone: 'Asia/Seoul',
};

function makePair(localApple: boolean, includeNumeric = true) {
  const read = jest.fn(async window => ({
    window,
    days: [],
    quantities: [],
    medications: [],
    sleep: [],
    symptoms: { entryCount: 0, recordedDays: 0, latest: [] },
    limitations: [],
    mutationGeneration: 0,
    deletionGeneration: 0,
  }));
  const base = createHealthContextTool(
    read as never,
    new LocalEvidenceReferenceRegistry(),
    'visit',
    false,
    async () => syntheticWindow,
  );
  const shared: EvidenceSearchTool = includeNumeric
    ? base
    : {
        ...base,
        inputSchema: {
          ...base.inputSchema,
          properties: Object.fromEntries(
            Object.entries(base.inputSchema.properties as JsonObject).filter(
              ([key]) => key !== 'numeric',
            ),
          ) as JsonObject,
        },
      };
  const adapted = taggedVisitPeriodTool(shared, localApple)!;
  return { read, shared, adapted };
}

function makeRequest(
  input: EvidenceSearchRequest['input'],
): EvidenceSearchRequest {
  return {
    operationRunId: 'synthetic-run',
    operationKey: 'synthetic-key',
    allowedScope: { sourceKinds: ['personal_record'] },
    input,
    resultLimit: 3,
    maxPayloadBytes: 16_000,
    signal: new AbortController().signal,
  };
}

test('derives Visit health tool shape from the shared definition in one function', () => {
  expect(healthContextToolDefinition('visit')).toEqual(
    healthContextToolDefinition('disease'),
  );
  expect(taggedVisitPeriodTool(undefined)).toBeUndefined();
  const nonHealth: EvidenceSearchTool = {
    id: 'local-personal-records',
    sourceKind: 'personal_record',
    execution: 'local_read_only',
    description: 'synthetic',
    inputSchema: {},
    parseInput: () => ({}),
    search: async () => ({ items: [], coverage: [], conflicts: [] }),
  };
  expect(taggedVisitPeriodTool(nonHealth)).toBe(nonHealth);

  const { shared, adapted } = makePair(true);
  expect(adapted.id).toBe(shared.id);
  expect(adapted.sourceKind).toBe(shared.sourceKind);
  expect(adapted.execution).toBe(shared.execution);
  const sharedProps = shared.inputSchema.properties as Record<string, unknown>;
  const adaptedProps = adapted.inputSchema.properties as Record<
    string,
    unknown
  >;
  expect(adaptedProps.topics).toEqual(sharedProps.topics);
  expect(adaptedProps.detail).toEqual(sharedProps.detail);
  expect(adaptedProps.period).toBeDefined();
  expect(adaptedProps).not.toHaveProperty('days');
  expect(adaptedProps).not.toHaveProperty('window');

  const withoutNumeric = makePair(false, false).adapted;
  expect(withoutNumeric.inputSchema.properties).not.toHaveProperty('numeric');
});

const win = (patch: JsonObject) => ({
  window: { ...syntheticWindow, ...patch },
});
const exp = (patch: JsonObject) => ({
  period: { mode: 'explicit', window: { ...syntheticWindow, ...patch } },
});
const utcPatch = {
  fromInclusive: '2026-10-01T00:00:00Z',
  toExclusive: '2026-10-02T00:00:00Z',
  timeZone: 'UTC',
};
const compactPatch = {
  fromInclusive: '2026-10-01T00:00+0900',
  toExclusive: '2026-10-05T00:00+0900',
};
const numericFilter = {
  threshold: {
    concept: 'sleep_asleep',
    unit: 'min',
    operator: 'gte',
    value: 360,
  },
};

test.each([
  ['omitted period', false, {}, {}],
  [
    'relative days',
    true,
    { days: 7, topics: ['sleep'], detail: 'weekly' },
    {
      period: { mode: 'relative', days: 7 },
      topics: ['sleep'],
      detail: 'weekly',
    },
  ],
  [
    'explicit ISO window with offset',
    false,
    { window: syntheticWindow, topics: ['measurements'], detail: 'daily' },
    {
      period: { mode: 'explicit', window: syntheticWindow },
      topics: ['measurements'],
      detail: 'daily',
    },
  ],
  ['explicit UTC window', true, win(utcPatch), exp(utcPatch)],
  [
    'Apple compact offset and minutes normalize to canonical instant',
    true,
    { window: syntheticWindow },
    exp(compactPatch),
  ],
  [
    'numeric threshold filter',
    true,
    { days: 7, numeric: numericFilter },
    { period: { mode: 'relative', days: 7 }, numeric: numericFilter },
  ],
] as const)(
  'valid input equivalence: %s',
  async (_label, localApple, flat, tagged) => {
    const sharedPair = makePair(localApple);
    const adaptedPair = makePair(localApple);
    const expected = sharedPair.shared.parseInput(flat);
    expect(expected).toBeDefined();
    expect(adaptedPair.adapted.parseInput(tagged)).toBeDefined();
    const sharedDispatch = jest.spyOn(adaptedPair.shared, 'search');
    await adaptedPair.adapted.search(makeRequest(tagged));
    expect(sharedDispatch).toHaveBeenCalledWith(
      expect.objectContaining({ input: expected }),
    );
  },
);

test.each([
  ['zero days', { days: 0 }, { period: { mode: 'relative', days: 0 } }],
  ['negative days', { days: -2 }, { period: { mode: 'relative', days: -2 } }],
  [
    'fractional days',
    { days: 1.5 },
    { period: { mode: 'relative', days: 1.5 } },
  ],
  [
    'reversed window',
    win({ toExclusive: syntheticWindow.fromInclusive }),
    exp({ toExclusive: syntheticWindow.fromInclusive }),
  ],
  [
    'date-only bound',
    win({ fromInclusive: '2026-10-01' }),
    exp({ fromInclusive: '2026-10-01' }),
  ],
  [
    'invalid time zone',
    win({ timeZone: 'Not/A_Zone' }),
    exp({ timeZone: 'Not/A_Zone' }),
  ],
  ['unknown field', { extra: true }, { extra: true }],
  [
    'mixed flat days and window',
    { days: 3, window: syntheticWindow },
    { days: 3, window: syntheticWindow },
  ],
  ['invalid detail', { detail: 'hourly' }, { detail: 'hourly' }],
  ['invalid topics', { topics: ['unknown'] }, { topics: ['unknown'] }],
  ['empty numeric placeholder', { numeric: {} }, { numeric: {} }],
  [
    'doseHistory rejected outside rag',
    win({ doseHistory: { page: 0, pageSize: 5 } }),
    exp({ doseHistory: { page: 0, pageSize: 5 } }),
  ],
  [
    'heartRate rejected outside rag',
    win({ heartRate: 'resting' }),
    exp({ heartRate: 'resting' }),
  ],
  ['null period', { days: null }, { period: null }],
  ['unknown period mode', { days: 'all' }, { period: { mode: 'all' } }],
] as const)(
  'rejects invalid input in both shapes: %s',
  async (_label, flat, tagged) => {
    const { read, shared, adapted } = makePair(true);
    expect(shared.parseInput(flat)).toBeUndefined();
    expect(adapted.parseInput(tagged)).toBeUndefined();
    await expect(adapted.search(makeRequest(tagged))).rejects.toThrow();
    expect(read).not.toHaveBeenCalled();
  },
);
