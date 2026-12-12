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

test.each([
  ['Apple basic offset', true, { window: rawWindow }, true],
  ['Apple canonical offset', true, { window: canonicalWindow }, true],
  ['Apple relative period', true, { days: 3 }, true],
  ['Apple omitted period', true, {}, true],
  ['non-Apple basic offset', false, { window: rawWindow }, false],
  ['ambiguous periods', true, { days: 3, window: rawWindow }, false],
  [
    'invalid reversed period',
    true,
    { window: { ...rawWindow, toExclusive: rawWindow.fromInclusive } },
    false,
  ],
  [
    'invalid time zone',
    true,
    { window: { ...rawWindow, timeZone: 'not-an-iana-zone' } },
    false,
  ],
  [
    'unoffered dose paging',
    true,
    { window: { ...rawWindow, doseHistory: { page: 0, pageSize: 5 } } },
    false,
  ],
  ['unknown top-level field', true, { window: rawWindow, extra: true }, false],
  ['null optional period', true, { window: null }, false],
] as const)(
  'Visit native period callback: %s',
  async (_name, apple, args, accepted) => {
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
      expect(nativeTool?.description).toContain(
        'Use either days or window, never both. Window timestamps must include seconds.',
      );
      const parameters = nativeTool?.parameters;
      if (parameters?.kind !== 'object')
        throw Error('Missing Visit tool schema');
      expect(
        parameters.properties.find(property => property.name === 'days'),
      ).toMatchObject({
        optional: true,
        schema: { kind: 'integer', minimum: 1 },
      });
      const window = parameters.properties.find(
        property => property.name === 'window',
      );
      expect(window?.optional).toBe(true);
      if (window?.schema.kind !== 'object')
        throw Error('Missing Visit window schema');
      for (const name of ['fromInclusive', 'toExclusive', 'timeZone']) {
        const property = window.schema.properties.find(
          value => value.name === name,
        );
        expect(property?.optional).toBe(false);
        expect(property?.description).toContain(
          name === 'timeZone'
            ? 'IANA time-zone name'
            : '2026-01-01T00:00:00+09:00',
        );
      }
    }
    if (!apple) {
      const tool = ordinary.requests[0]?.tools?.find(
        candidate => candidate.name === 'local-health-context',
      );
      expect(tool?.description).toBe(
        healthContextToolDefinition('visit').description,
      );
    }
    if (!accepted) {
      expect(result.status).toBe('rejected_output');
      expect(search).not.toHaveBeenCalled();
      expect(apple ? sent : ordinary.requests.length).toBe(1);
      return;
    }
    expect(result.status).toBe('ready');
    expect(sent).toBe(2);
    expect(search).toHaveBeenCalledTimes(1);
    expect(search).toHaveBeenCalledWith(
      expect.objectContaining({
        input: {
          ...('window' in args ? { window: canonicalWindow } : args),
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
