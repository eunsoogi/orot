import type { EvidenceSearchRequest } from '@orot/agent-runtime';
import { AppleFoundationModelsProvider } from '@orot/provider-apple';
import { FakeNativeBridge } from '../../../../../../packages/provider-apple/__tests__/providerTestSupport';
import { parseHealthContextToolInput } from '../../../conversationTools/healthContextTool';
import { healthContextToolDefinition } from '../../../conversationTools/healthContextToolDefinition';
import { serializeAppleRequest } from '../../../providers/apple/serializeRequest';
import { modelResponseFixture } from '../testing/modelResponseFixture';
import {
  makeProvider,
  preparedContext,
  selectedOption,
  successfulOutputs,
} from '../testing/workflowFixtures';
import { runVisitQuestionWorkflow } from '../workflow';

const rawWindow = {
  fromInclusive: '2026-01-03T00:00:00.123456+0900',
  toExclusive: '2026-01-05T00:00:00+0900',
  timeZone: 'Asia/Seoul',
};
const canonicalWindow = {
  ...rawWindow,
  fromInclusive: '2026-01-03T00:00:00.123456+09:00',
  toExclusive: '2026-01-05T00:00:00+09:00',
};

const explicit = (window: typeof rawWindow) => ({
  period: { mode: 'explicit', window },
});
const relative = { period: { mode: 'relative', days: 3 } };

test.each([
  [
    'Apple basic offset',
    true,
    explicit(rawWindow),
    { window: canonicalWindow },
  ],
  [
    'Apple canonical offset',
    true,
    explicit(canonicalWindow),
    { window: canonicalWindow },
  ],
  ['Apple relative period', true, relative, { days: 3 }],
  ['Apple omitted period', true, {}, {}],
  ['non-Apple basic offset', false, { window: rawWindow }, undefined],
  [
    'non-Apple canonical offset',
    false,
    { window: canonicalWindow },
    { window: canonicalWindow },
  ],
  ['legacy mixed periods', true, { days: 3, window: rawWindow }, undefined],
  [
    'mixed tagged period',
    true,
    {
      period: { ...relative.period, window: rawWindow },
    },
    undefined,
  ],
  [
    'flat field beside tag',
    true,
    { ...relative, window: rawWindow },
    undefined,
  ],
  ['unknown mode', true, { period: { mode: 'all' } }, undefined],
  ['missing relative value', true, { period: { mode: 'relative' } }, undefined],
  [
    'invalid relative value',
    true,
    {
      period: { mode: 'relative', days: 0 },
    },
    undefined,
  ],
  [
    'invalid reversed period',
    true,
    explicit({
      ...rawWindow,
      toExclusive: rawWindow.fromInclusive,
    }),
    undefined,
  ],
  [
    'invalid time zone',
    true,
    explicit({
      ...rawWindow,
      timeZone: 'not-an-iana-zone',
    }),
    undefined,
  ],
  [
    'unoffered dose paging',
    true,
    {
      period: {
        mode: 'explicit',
        window: { ...rawWindow, doseHistory: { page: 0, pageSize: 5 } },
      },
    },
    undefined,
  ],
  [
    'unknown top-level field',
    true,
    { ...explicit(rawWindow), extra: true },
    undefined,
  ],
  ['null optional period', true, { period: null }, undefined],
] as const)(
  'Visit native period callback: %s',
  async (_name, apple, args, parsedPeriod) => {
    const original = preparedContext();
    const search = jest.fn(async (_request: EvidenceSearchRequest) => ({
      items: [original.supplementalEvidence],
      coverage: [
        {
          sourceKind: 'personal_record' as const,
          searchedSourceIds: [original.supplementalEvidence.sourceId],
          gaps: [],
          truncated: false,
          resultLimit: 1,
          returnedCount: 1,
        },
      ],
      conflicts: [],
    }));
    const prepared = {
      ...original,
      healthContextTool: {
        ...healthContextToolDefinition('visit'),
        parseInput: (value: unknown) =>
          parseHealthContextToolInput(value, false),
        search,
      },
    };
    const outputs = successfulOutputs(
      original.initialEvidence,
      original.supplementalEvidence,
    );
    outputs[0] = JSON.stringify({
      text: '',
      toolCalls: [
        {
          id: 'synthetic-period-callback',
          name: 'local-health-context',
          arguments: { ...args, topics: ['sleep'], detail: 'weekly' },
        },
      ],
      finishReason: 'tool_calls',
    });
    const native = new FakeNativeBridge();
    let sent = 0;
    const generate = jest.fn(
      async (_request: Parameters<FakeNativeBridge['generate']>[0]) =>
        modelResponseFixture(outputs[sent++] ?? ''),
    );
    native.generate = generate;
    const ordinary = makeProvider(outputs);
    const provider = apple
      ? new AppleFoundationModelsProvider(native)
      : ordinary.provider;
    const { selection, option } = selectedOption(provider, 'on-device');
    const result = await runVisitQuestionWorkflow({
      prepared,
      selection,
      providerOptions: [option],
    });
    expect(original.searchEvidence).not.toHaveBeenCalled();
    if (_name === 'Apple canonical offset') {
      const first = generate.mock.calls[0]![0];
      const nativeTool = serializeAppleRequest(first).nativeTools.find(
        tool => tool.name === 'local-health-context',
      );
      const parameters = nativeTool?.parameters;
      if (parameters?.kind !== 'object')
        throw Error('Missing Visit tool schema');
      expect(parameters.properties.map(property => property.name)).toEqual([
        'period',
        'topics',
        'detail',
      ]);
      const period = parameters.properties[0];
      expect(period?.optional).toBe(true);
      if (period?.schema.kind !== 'union')
        throw Error('Missing exclusive Visit period schema');
      expect(period.schema.choices).toMatchObject([
        {
          kind: 'object',
          properties: [
            { name: 'mode', optional: false, schema: { values: ['relative'] } },
            {
              name: 'days',
              optional: false,
              schema: { kind: 'integer', minimum: 1 },
            },
          ],
        },
        {
          kind: 'object',
          properties: [
            { name: 'mode', optional: false, schema: { values: ['explicit'] } },
            { name: 'window', optional: false, schema: { kind: 'object' } },
          ],
        },
      ]);
    }
    if (!apple) {
      const tool = ordinary.requests[0]?.tools?.find(
        candidate => candidate.name === 'local-health-context',
      );
      expect(tool?.description).toBe(
        healthContextToolDefinition('visit').description,
      );
    }
    if (!parsedPeriod) {
      expect(result.status).toBe('rejected_output');
      expect(search).not.toHaveBeenCalled();
      expect(apple ? sent : ordinary.requests.length).toBe(1);
      return;
    }
    expect(result.status).toBe('ready');
    if (apple) {
      expect(sent).toBe(2);
      const continuation = serializeAppleRequest(generate.mock.calls[1]![0]);
      expect(continuation.nativeToolCalls).toEqual([
        {
          id: 'synthetic-period-callback',
          name: 'local-health-context',
          arguments: { ...args, topics: ['sleep'], detail: 'weekly' },
        },
      ]);
      expect(continuation.nativeToolResults).toEqual([
        expect.objectContaining({ toolCallId: 'synthetic-period-callback' }),
      ]);
    } else {
      expect(ordinary.requests).toHaveLength(2);
    }
    expect(search).toHaveBeenCalledTimes(1);
    expect(search).toHaveBeenCalledWith(
      expect.objectContaining({
        input: {
          ...parsedPeriod,
          topics: ['sleep'],
          detail: 'weekly',
        },
      }),
    );
    if (result.status === 'ready')
      expect(result.questions[0]?.citations).toEqual([
        original.supplementalEvidence,
      ]);
  },
);
