import type { LanguageModelRequest } from '@orot/model-runtime';
import {
  answer,
  record,
} from '../../../ragConversation/testSupport/structuredPossibilityReportFixture';
import { voiceSettingsStore } from '../../../voiceSettings/voiceSettingsStore';
import { apiCredentialMutation } from '../../../voiceSettings/voiceConsentIdentity';
import type {
  ApiHttpRequest,
  ApiHttpStreamPacket,
  ApiHttpStreamTransport,
} from '../../apiKey/apiKeyProviderTypes';
import {
  streamFrame,
  streamKey,
  streamRequest,
} from '../../apiKey/testSupport/syntheticApiKeyStream';
import { createOpenAiResponsesConversationProvider } from '../openAiResponsesConversationAdapter';

jest.mock('../../../voiceSettings/voiceSettingsStore', () => ({
  voiceSettingsStore: {
    accountRevisionMatches: jest.fn(),
    responsesCredentials: jest.fn(),
  },
}));
jest.mock('../../../voiceSettings/voiceConsentIdentity', () => ({
  apiCredentialMutation: { capture: jest.fn(), subscribe: jest.fn() },
}));

function fixture(
  output: readonly unknown[],
  terminal = true,
  previews: readonly unknown[] = [],
) {
  const requests: ApiHttpRequest[] = [];
  const packets: ApiHttpStreamPacket[] = [
    { type: 'open' },
    streamFrame({
      type: 'response.created',
      response: { id: 'synthetic-turn' },
    }),
    ...previews.map(streamFrame),
    ...(terminal
      ? [
          streamFrame({
            type: 'response.completed',
            response: { id: 'synthetic-turn', status: 'completed', output },
          }),
        ]
      : []),
    { type: 'end' },
  ];
  jest.mocked(voiceSettingsStore.accountRevisionMatches).mockReturnValue(true);
  jest
    .mocked(voiceSettingsStore.responsesCredentials)
    .mockResolvedValue(streamKey);
  jest.mocked(apiCredentialMutation.capture).mockReturnValue(() => true);
  jest.mocked(apiCredentialMutation.subscribe).mockReturnValue(jest.fn());
  const transport: ApiHttpStreamTransport = async function* (request) {
    requests.push(request);
    yield* packets;
  };
  return {
    provider: createOpenAiResponsesConversationProvider(
      'synthetic-responses',
      7,
      transport,
    )!,
    requests,
  };
}

const localTool = {
  type: 'function_call',
  status: 'completed',
  call_id: 'synthetic-local',
  name: 'read_records',
  arguments: '{"count":2}',
};

it('makes an ordinary public Responses request and preserves local tools and replies', async () => {
  const f = fixture([localTool]);
  const res = await f.provider.generate(streamRequest);
  const first = f.requests[0]!;
  const parsed = JSON.parse(first.body!);
  expect(first.url).toBe('https://api.openai.com/v1/responses');
  expect(first.headers.Authorization).toBe(`Bearer ${streamKey}`);
  expect(parsed).toMatchObject({
    model: 'synthetic-responses',
    stream: true,
    store: false,
    tools: [{ type: 'function', name: 'read_records' }],
  });
  expect(res).toMatchObject({
    ok: true,
    value: {
      finishReason: 'tool_calls',
      toolCalls: [
        {
          id: 'synthetic-local',
          name: 'read_records',
          arguments: { count: 2 },
        },
      ],
    },
  });
  const next = fixture([
    {
      type: 'message',
      role: 'assistant',
      status: 'completed',
      content: [{ type: 'output_text', text: 'Synthetic answer' }],
    },
  ]);
  const request: LanguageModelRequest = {
    ...streamRequest,
    messages: [
      ...streamRequest.messages,
      {
        role: 'assistant',
        content: '',
        toolCalls: res.ok ? res.value.toolCalls : [],
      },
      { role: 'tool', toolCallId: 'synthetic-local', result: { count: 2 } },
    ],
  };
  await expect(next.provider.generate(request)).resolves.toMatchObject({
    ok: true,
    value: { text: 'Synthetic answer' },
  });
  expect(JSON.parse(next.requests[0]!.body!).input).toEqual(
    expect.arrayContaining([
      {
        type: 'function_call_output',
        call_id: 'synthetic-local',
        output: '{"count":2}',
      },
    ]),
  );
});

it('never executes tool calls in an unfinished turn or a disallowed schema', async () => {
  await expect(
    fixture([localTool], false).provider.generate(streamRequest),
  ).resolves.toMatchObject({ ok: false });
  await expect(
    fixture([
      { ...localTool, arguments: '{"count":"wrong"}' },
    ]).provider.generate(streamRequest),
  ).resolves.toMatchObject({ ok: false });
  await expect(
    fixture([{ ...localTool, name: 'invented_tool' }]).provider.generate(
      streamRequest,
    ),
  ).resolves.toMatchObject({ ok: false });
});

it('does not POST after the caller authorization has expired', async () => {
  const f = fixture([localTool]);
  const dispose = jest.fn();
  await expect(
    f.provider.generate(streamRequest, {
      nativeHandoffFence: async () => ({ current: () => false, dispose }),
    }),
  ).resolves.toMatchObject({ ok: false });
  expect(f.requests).toHaveLength(0);
  expect(dispose).toHaveBeenCalledTimes(1);
});

const reportEnvelope = {
  type: 'result',
  value: { answerKind: 'grounded', answer },
  citations: [record.evidenceId],
};
const reportRequest: LanguageModelRequest = {
  ...streamRequest,
  responseFormat: {
    name: 'synthetic_report',
    schema: { type: 'object', const: reportEnvelope },
  },
};

const reportMessage = (text: string, phase?: string | null) => ({
  type: 'message',
  role: 'assistant',
  status: 'completed',
  phase,
  content: [{ type: 'output_text', text }],
});
const reportText = JSON.stringify(reportEnvelope);

it('decodes only the completed final report after interim commentary', async () => {
  const f = fixture(
    [
      reportMessage('Synthetic progress.', 'commentary'),
      reportMessage(reportText, 'final_answer'),
    ],
    true,
    [{ type: 'response.output_text.delta', delta: 'Synthetic progress.' }],
  );
  const events = [];
  for await (const event of f.provider.stream!(reportRequest)) {
    events.push(event);
  }
  expect(events).toMatchObject([
    {
      ok: true,
      value: {
        type: 'completed',
        response: { text: reportText, structuredOutput: reportEnvelope },
      },
    },
  ]);
  expect(f.requests).toHaveLength(1);
});

it('keeps legacy unphased final reports', async () => {
  const f = fixture([reportMessage(reportText, null)]);
  const result = await f.provider.generate(reportRequest);
  expect(result).toMatchObject({
    ok: true,
    value: { structuredOutput: reportEnvelope },
  });
});

it('does not promote structured commentary to a final report', async () => {
  const f = fixture([reportMessage(reportText, 'commentary')]);
  await expect(f.provider.generate(reportRequest)).resolves.toMatchObject({
    ok: false,
    error: { code: 'malformed_response' },
  });
});

it('never publishes a valid-looking final alongside a typed refusal', async () => {
  const output = [
    {
      ...reportMessage('', 'commentary'),
      content: [{ type: 'refusal', refusal: 'Synthetic terminal status' }],
    },
    reportMessage(reportText, 'final_answer'),
  ];
  await expect(
    fixture(output).provider.generate(reportRequest),
  ).resolves.toMatchObject({
    ok: false,
    error: { code: 'safety_refusal', retryable: false },
  });
});
