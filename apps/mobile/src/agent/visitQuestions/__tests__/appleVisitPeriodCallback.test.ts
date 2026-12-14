import type { EvidenceSearchRequest } from '@orot/agent-runtime';
import { AppleFoundationModelsProvider } from '@orot/provider-apple';
import { FakeNativeBridge } from '../../../../../../packages/provider-apple/__tests__/providerTestSupport';
import { parseHealthContextToolInput } from '../../../conversationTools/healthContextTool';
import { healthContextToolDefinition } from '../../../conversationTools/healthContextToolDefinition';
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
    native.generate = jest.fn(async () =>
      modelResponseFixture(outputs[sent++] ?? ''),
    );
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
        input: { window: canonicalWindow, topics: ['sleep'], detail: 'weekly' },
      }),
    );
    if (result.status === 'ready')
      expect(result.questions[0]?.citations).toEqual([
        original.supplementalEvidence,
      ]);
  },
);
