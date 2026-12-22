import { APPLE_PROVIDER_CAPABILITIES } from '@orot/provider-apple';
import {
  makeProvider,
  selectedOption,
} from '../../../agent/visitQuestions/testSupport/workflowFixtures';
import { requireSelectedAi } from '../../../aiFeatures/integration/provider';
import { readySelection } from '../../../aiFeatures/integration/selectedAiProviderResolution';
import { conversationToolDefinitionsForProvider } from '../../../../../../packages/agent-runtime/src/multiAgent/guidedSchema';
import { wrapEvidenceSearch } from '../../../aiFeatures/integration/wrapEvidenceSearch';
import { executionOptions } from '../../../aiFeatures/integration/featureServiceExecution';
import { buildDailyReportModelRequest } from '../../../aiFeatures/integration/dailyReportModelRequest';
import { serializeAppleRequest } from '../serializeRequest';
import { createHealthContextTool } from '../../../conversationTools/healthContextTool';
import { withNativeHealthDayMinimum } from '../../../conversationTools/healthContextToolDefinition';
import { taggedVisitPeriodTool } from '../../../agent/visitQuestions/taggedVisitPeriodTool';
import { LocalEvidenceReferenceRegistry } from '../../../aiFeatures/integration/evidenceRegistry';

test('serializes the actual longitudinal tool before selection on Apple native tool calling', () => {
  const read = jest.fn(async () => {
    throw new Error('No preloading');
  });
  const tool = createHealthContextTool(
    read,
    new LocalEvidenceReferenceRegistry(),
  );
  const native = serializeAppleRequest({
    messages: [{ role: 'user', content: 'Synthetic summary request' }],
    tools: [
      {
        name: tool.id,
        description: tool.description,
        inputSchema: tool.inputSchema,
      },
    ],
    toolChoice: 'required',
  });
  expect(native.nativeTools).toHaveLength(1);
  expect(native.nativeTools![0]?.parameters).toMatchObject({
    kind: 'object',
    properties: expect.arrayContaining([
      expect.objectContaining({
        name: 'days',
        schema: expect.objectContaining({ kind: 'integer' }),
        optional: true,
      }),
    ]),
  });
  expect(read).not.toHaveBeenCalled();
  expect(tool.parseInput({ days: 365 })).toMatchObject({ days: 365 });
  expect(tool.parseInput({ days: -1 })).toBeUndefined();
  expect(tool.parseInput({})?.days).toBeUndefined();
  expect(tool.parseInput({ days: 30 })).toMatchObject({ days: 30 });
});

test.each(['visit', 'disease', 'rag'] as const)(
  'keeps exact Apple day guidance and unchanged parser policy for %s',
  feature => {
    const read = jest.fn(async () => {
      throw new Error('No preloading');
    });
    const registry = new LocalEvidenceReferenceRegistry();
    const tool = createHealthContextTool(read, registry, feature);
    function request(apple: boolean) {
      const capabilities = apple
        ? APPLE_PROVIDER_CAPABILITIES
        : {
            ...APPLE_PROVIDER_CAPABILITIES,
            nativeToolIntegerMinimum: undefined,
          };
      // Use the actual resolver shape; the evidence workflow reads the selected option.
      const { provider } = makeProvider([]);
      const { selection, option } = selectedOption(
        { ...provider, capabilities },
        'on-device',
      );
      const selected = requireSelectedAi(readySelection(selection, [option]));
      const bound =
        feature === 'visit'
          ? apple
            ? [withNativeHealthDayMinimum(tool)]
            : [tool]
          : executionOptions({
              selected,
              registry,
              tools: [tool],
              operationRunId: 'synthetic',
              consent: { authorize: jest.fn() },
              consentPurpose:
                feature === 'disease'
                  ? 'disease_hypotheses'
                  : 'record_conversation',
            }).tools;
      const tools = conversationToolDefinitionsForProvider(
        bound.map(item =>
          wrapEvidenceSearch(item, (_request, _runtime, dispatch) =>
            dispatch(),
          ),
        ),
        capabilities,
      );
      return serializeAppleRequest({
        messages: [{ role: 'user', content: 'Synthetic request' }],
        tools,
        toolChoice: 'required',
      });
    }
    const native = request(true).nativeTools[0]!.parameters;
    const other = request(false).nativeTools[0]!.parameters;
    if (native.kind !== 'object' || other.kind !== 'object')
      throw Error('Expected canonical tool object');
    const pick = (name: string) =>
      native.properties.find(p => p.name === name)!;
    expect(pick('days')).toMatchObject({
      optional: true,
      schema: { kind: 'integer', minimum: 1 },
    });
    expect(other.properties.find(p => p.name === 'days')?.schema).toEqual({
      kind: 'integer',
    });
    expect(pick('topics')).toMatchObject({
      optional: true,
      schema: { kind: 'array', minimumElements: 1, maximumElements: 5 },
    });
    const window = pick('window');
    if (window.schema.kind !== 'object')
      throw Error('Expected canonical window object');
    const dose = feature === 'rag';
    expect(Boolean(window.description?.includes('Optional doseHistory'))).toBe(
      dose,
    );
    expect(window.schema.properties.some(p => p.name === 'doseHistory')).toBe(
      dose,
    );
    expect(tool.inputSchema).toHaveProperty('properties.days.type', 'integer');
    expect(tool.nativeToolIntegerMinimum).toBeUndefined();
    expect(tool.inputSchema).not.toHaveProperty('properties.days.minimum');
    const explicit = {
      fromInclusive: '2026-10-01T00:00:00Z',
      toExclusive: '2026-10-03T00:00:00Z',
      timeZone: 'UTC',
    };
    expect(tool.parseInput({})).toMatchObject({ detail: 'summary' });
    expect(tool.parseInput({})?.days).toBeUndefined();
    expect(tool.parseInput({ window: explicit })).toBeDefined();
    expect(tool.parseInput({ days: 1 })).toBeDefined();
    for (const input of [
      { days: 0 },
      { days: -1 },
      { days: 1.5 },
      { days: '1' },
      { days: 1, window: explicit },
      { topics: [] },
      { window: { ...explicit, doseHistory: { page: 0, pageSize: 21 } } },
    ])
      expect(tool.parseInput(input)).toBeUndefined();
    expect(
      Boolean(
        tool.parseInput({
          window: { ...explicit, doseHistory: { page: 0, pageSize: 20 } },
        }),
      ),
    ).toBe(dose);
    expect(read).not.toHaveBeenCalled();
  },
);
test('does not add the longitudinal tool to Daily Summary model requests', () => {
  expect(
    serializeAppleRequest(buildDailyReportModelRequest({ facts: [] }))
      .nativeTools,
  ).toEqual([]);
});

test('guides Visit native window timestamps into the existing canonical offset format', () => {
  const read = jest.fn(async () => {
    throw new Error('Guidance inspection must not read local evidence.');
  });
  const registry = new LocalEvidenceReferenceRegistry();
  const visit = createHealthContextTool(read, registry, 'visit');
  const guided = taggedVisitPeriodTool(visit, true)!;
  const apple = serializeAppleRequest({
    messages: [{ role: 'user', content: 'Synthetic explicit Visit window' }],
    tools: conversationToolDefinitionsForProvider(
      [guided],
      APPLE_PROVIDER_CAPABILITIES,
    ),
    toolChoice: 'required',
  });
  const parameters = apple.nativeTools[0]?.parameters;
  if (parameters?.kind !== 'object')
    throw new Error('Expected the native longitudinal tool object.');
  const period = parameters.properties.find(p => p.name === 'period');
  if (period?.schema.kind !== 'union')
    throw new Error('Expected the tagged native period union.');
  expect(period.optional).toBe(true);
  const fields = period.schema.choices.flatMap(item =>
    item.kind === 'object' ? item.properties : [],
  );
  const pick = (name: string) => fields.find(item => item.name === name);
  expect(pick('days')).toMatchObject({
    optional: false,
    schema: { kind: 'integer', minimum: 1 },
  });
  const windowField = pick('window');
  if (windowField?.schema.kind !== 'object')
    throw new Error('Expected the native explicit window object.');
  expect(windowField.optional).toBe(false);
  for (const name of ['fromInclusive', 'toExclusive', 'timeZone'])
    expect(
      windowField.schema.properties.find(p => p.name === name),
    ).toMatchObject({ optional: false, schema: { kind: 'string' } });
  const hints = [
    '[fromInclusive,toExclusive)',
    '+09:00',
    'not +0900',
    'or dates alone',
    'IANA zone',
    'not an offset',
  ];
  for (const hint of hints) expect(windowField.description).toContain(hint);
  expect(parameters.properties.find(p => p.name === 'numeric')).toMatchObject({
    optional: true,
    schema: { kind: 'object' },
  });
  expect(visit.inputSchema).toHaveProperty(
    'properties.numeric.description',
    expect.stringContaining('beforeStart,beforeEnd,afterStart,afterEnd'),
  );
  const window = {
    fromInclusive: '2026-01-01T08:30:00+09:00',
    toExclusive: '2026-01-02T00:00:00+09:00',
    timeZone: 'Asia/Seoul',
  };
  expect(visit.parseInput({ window })).toMatchObject({ window });
  const invalid = [
    { window: { ...window, fromInclusive: '2026-01-01T08:30:00+0900' } },
    { window: { ...window, fromInclusive: '2026-01-01' } },
    { window, days: 1 },
    { window: null },
  ];
  for (const bad of invalid) expect(visit.parseInput(bad)).toBeUndefined();
  expect(visit.parseInput({})?.window).toBeUndefined();
  for (const feature of ['visit', 'disease', 'rag'] as const)
    expect(
      createHealthContextTool(read, registry, feature).inputSchema,
    ).not.toHaveProperty(
      'properties.window.properties.fromInclusive.description',
    );
  expect(read).not.toHaveBeenCalled();
});
